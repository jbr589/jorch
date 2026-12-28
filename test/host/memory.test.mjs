// The limits of memory on the real systemd, on a workstation only, without Claude Code: a false `claude` in PATH is the harness, and
// runs its commands as Claude Code does, after `$CLAUDE_ENV_FILE`. Every allocation has a fixed size, at most 2 GB in all and a
// limit of time, and starts only where the limit is seen on the group. Each test has a registry of its own, hence a slice.
import { makeRepo, run, seed } from '../helpers/repo.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import * as adapters from '../../src/adapters.mjs';
import { CHECK_DELAY } from '../../src/config.mjs';
import { isAlive } from '../../src/hold.mjs';
import { take } from '../../src/reserve.mjs';
import { evaluate } from '../../src/pending.mjs';
import { outDir } from '../../src/runner/tmux.mjs';
import { dropSlice, sliceName } from '../helpers/slice.mjs';

const src = new URL('../../src/', import.meta.url).href;
const HEAVY = fileURLToPath(new URL('../../src/heavy-cli.mjs', import.meta.url));
const GB = 1024 ** 3;
const MARGIN = { timeout: 120_000 };

// What the false harness and its commands share. `limits`: those of the group of the caller and of its slice. `command`: a Bash
// command as Claude Code plays it, killed with its whole process group after 30 seconds.
const AGENT = `import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const out = process.env.JORCH_OUT;
export const say = (what) => appendFileSync(join(out, 'seen.jsonl'), JSON.stringify(what) + '\\n');
const read = (file) => readFileSync(file, 'utf8').trim();
export const group = () => join('/sys/fs/cgroup', /^0::(.*)$/m.exec(read('/proc/self/cgroup'))[1]);
export const limits = () => {
  const [own, slice] = [group(), dirname(group())];
  const of = (dir) => [read(join(dir, 'memory.max')), read(join(dir, 'memory.swap.max'))];
  return { own: of(own), slice: of(slice), name: slice.split('/').at(-1) };
};
export const adj = () => Number(read('/proc/self/oom_score_adj'));
export const command = (script) => new Promise((done) => {
  const began = Date.now();
  const child = spawn('bash', ['-c', '. "$CLAUDE_ENV_FILE"\\n' + script], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let [stdout, stderr] = ['', ''];
  child.stdout.on('data', (text) => (stdout += text));
  child.stderr.on('data', (text) => (stderr += text));
  const late = setTimeout(() => process.kill(-child.pid, 'SIGKILL'), 30_000);
  child.on('close', (code, signal) => {
    clearTimeout(late);
    done({ code, signal, stdout, stderr, lasted: Date.now() - began });
  });
});
writeFileSync(join(out, 'alloc.cjs'), 'Buffer.alloc(Number(process.argv[2]) * 2 ** 20, 1); ' +
  'setTimeout(() => {}, Number(process.argv[3] ?? 0) * 1000);');
export const alloc = (mb, seconds = 0) => \`timeout -s KILL 30 '\${process.execPath}' '\${join(out, 'alloc.cjs')}' \${mb} \${seconds}\`;
export const hold = () => setInterval(() => {}, 1000);
`;

const killed = ({ code, signal }) => signal === 'SIGKILL' || code === 137;

async function until(what, check) {
  for (const end = Date.now() + 60_000; Date.now() < end; await pause(100)) if (check()) return;
  assert.fail(`never seen: ${what}`);
}

// A registry of its own with these limits, runs S1 and S2 reserved, and a false `claude` in PATH that plays the module that the test
// gives to a session. Everything that has been opened is stopped, and the slice goes with its limit.
async function onHost(t, memory, fn) {
  const made = makeRepo(t);
  const { root, repo, state } = made;
  const registry = made.registry();
  writeFileSync(join(state, 'config.json'), JSON.stringify({ memory }));
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'claude'), `#!${process.execPath}\nimport(require('path').join(process.env.JORCH_OUT, 'play.mjs'));\n`);
  chmodSync(join(bin, 'claude'), 0o755);
  const { PATH } = process.env;
  process.env.PATH = `${bin}:${PATH}`;
  const sessions = seed(registry, (tx) => {
    tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", repo);
    return ['S1', 'S2'].map((address) => {
      tx.run("INSERT INTO session (address, name, repo, type, permission_mode) VALUES (?, 'P', ?, 'run', 'manual')", address, repo);
      return take(tx, 'session', address, CHECK_DELAY);
    });
  });
  const play = (session, script) => {
    const out = outDir(registry, session.address);
    writeFileSync(join(out, 'agent.mjs'), AGENT);
    writeFileSync(join(out, 'play.mjs'), `import * as agent from './agent.mjs';\n${script}`);
  };
  const open = (session) => adapters.open(registry, session, { cwd: repo, prompt: 'Play.', level: null });
  const seen = (address) => {
    const file = join(state, 'out', address, 'seen.jsonl');
    return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
  };
  const next = async (address, count = 1) => {
    await until(`${count} lines from ${address}`, () => seen(address).length >= count);
    return seen(address);
  };
  const live = (address) => isAlive(registry.get('SELECT process FROM session WHERE address = ?', address).process);
  const tmux = (...args) => spawnSync('tmux', ['-L', `jorch-${registry.id}`, ...args], { encoding: 'utf8' });
  try {
    await fn({ made, registry, state, sessions, play, open, seen, next, live, tmux });
  } finally {
    process.env.PATH = PATH;
    for (const address of ['S1', 'S2']) await adapters.stop(registry, { address, attempt: Infinity });
    tmux('kill-server');
    dropSlice(registry);
    assertNothingLeft(registry);
  }
}

// No unit of the registry, and no setting of its slice.
function assertNothingLeft(registry) {
  const names = [sliceName(registry), `jorch-${registry.id}-*`];
  const { stdout } = spawnSync('systemctl', ['--user', 'list-units', '--all', '--plain', '--no-legend', ...names], { encoding: 'utf8' });
  assert.equal(stdout, '');
  const runtime = join(process.env.XDG_RUNTIME_DIR, 'systemd');
  for (const folder of ['user.control', 'transient']) {
    const found = existsSync(join(runtime, folder)) ? readdirSync(join(runtime, folder)) : [];
    assert.deepEqual(found.filter((name) => name.startsWith(sliceName(registry))), [], folder);
  }
}

test('a command that goes over the memory of its session is killed at once and alone, and the session goes on', MARGIN, async (t) => {
  await onHost(t, { session: '1G', total: '2G' }, async ({ registry, sessions: [session], play, open, next, live, made }) => {
    play(session, `
const { limits, say, command, alloc, hold, group } = agent;
const found = limits();
say(found);
if (found.own[0] !== '${GB}') process.exit(1); // no filling without the limit in force
const other = command('sleep 6; echo still here');
const big = await command(alloc(1500));
say(big);
say(await command('echo goes on'));
say(await other);
say(await command('JORCH_STATE_DIR=${made.state} ${process.execPath} ${HEAVY} ' + alloc(1500)));
hold();
`);
    open(session);
    const [limits, big, after, other, heavy] = await next('S1', 5);
    assert.deepEqual(limits, { own: [String(GB), '0'], slice: [String(2 * GB), '0'], name: sliceName(registry) });
    assert.ok(killed(big), JSON.stringify(big));
    assert.ok(big.lasted < 15_000, `killed after ${big.lasted} ms`);
    assert.deepEqual([after.code, after.stdout], [0, 'goes on\n']);
    assert.deepEqual([other.code, other.stdout], [0, 'still here\n']);
    assert.ok(live('S1'));
    // What `jorch-heavy` says of it, from the real count of its group.
    assert.equal(heavy.code, 137, heavy.stderr);
    assert.match(heavy.stderr, /^warning: the system has killed a process of this session for lack of memory: see memory in the guide$/m);
  });
});

test('all the sessions of a registry have a second limit together, and none has the swap', MARGIN, async (t) => {
  await onHost(t, { session: '1536M', total: '1G' }, async ({ registry, sessions, play, open, next, live }) => {
    // S2 allocates once the slice holds what S1 has: two that fill at the same time may both be taken before the first is gone.
    for (const [session, after] of [[sessions[0], 0], [sessions[1], 600]]) {
      play(session, `
const { limits, say, command, alloc, hold, group } = agent;
import { readFileSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';
const found = limits();
say(found);
if (found.own[0] !== '${1.5 * GB}' || found.slice[0] !== '${GB}') process.exit(1);
const held = () => Number(readFileSync(group() + '/../memory.current', 'utf8'));
for (let tries = 0; tries < 300 && held() < ${after} * 2 ** 20; tries++) await pause(100);
say(await command(alloc(600, 10)));
hold();
`);
      open(session);
    }
    const all = [await next('S1', 2), await next('S2', 2)];
    for (const [limits] of all) assert.deepEqual(limits, { own: [String(1.5 * GB), '0'], slice: [String(GB), '0'], name: sliceName(registry) });
    // Neither command goes over the limit of its session: the kill is the one of the total. The kernel may take both.
    const commands = all.map(([, done]) => done);
    assert.ok(commands.some(killed), JSON.stringify(commands));
    assert.ok(commands.every((one) => killed(one) || one.code === 0), JSON.stringify(commands));
    assert.deepEqual([live('S1'), live('S2')], [true, true]);
  });
});

// The tmux server is started by a process with the mark of a command, as from a command of another session.
test('the kernel takes the commands before the agent, even many and small ones, also under a tmux server of a command', MARGIN, async (t) => {
  await onHost(t, { session: '1G', total: '2G' }, async ({ sessions: [session], play, state, next, live, tmux }) => {
    play(session, `
const { limits, adj, say, command, alloc, hold } = agent;
const own = Buffer.alloc(200 * 2 ** 20, 1);
const found = limits();
say({ ...found, adj: adj() });
if (found.own[0] !== '${GB}') process.exit(1);
const one = alloc(100, 20); // held long enough for the last one to start, on a busy machine
say(await command('cat /proc/self/oom_score_adj; for i in $(seq 12); do { ' + one + '; echo "$?"; } & done; wait'));
say({ held: own.length, adj: adj() });
hold();
`);
    const launcher = join(state, 'launch.mjs');
    writeFileSync(launcher, `import { writeFileSync } from 'node:fs';
writeFileSync('/proc/self/oom_score_adj', '500');
const { openRegistry } = await import('${src}registry.mjs');
const adapters = await import('${src}adapters.mjs');
adapters.open(openRegistry({ dir: ${JSON.stringify(state)} }), ${JSON.stringify(session)}, { cwd: '/', prompt: 'Play.', level: null });
`);
    const launched = await run(process.execPath, [launcher], { env: { PATH: process.env.PATH, JORCH_STATE_DIR: state } });
    assert.equal(launched.code, 0, launched.stderr);
    const [start, done, end] = await next('S1', 3);
    const server = tmux('display-message', '-p', '#{pid}').stdout.trim();
    assert.equal(readFileSync(`/proc/${server}/oom_score_adj`, 'utf8').trim(), '500', 'the premise: the server has the mark');
    assert.equal(start.adj, 200);
    const [mark, ...codes] = done.stdout.trim().split('\n');
    assert.equal(mark, '500');
    assert.equal(codes.length, 12, done.stdout + done.stderr);
    assert.ok(codes.includes('137') && codes.every((code) => ['0', '137'].includes(code)), codes.join(' '));
    assert.deepEqual(end, { held: 200 * 2 ** 20, adj: 200 });
    assert.ok(live('S1'));
  });
});

// The text of the notice `interrupted`, without the line that says what to do.
async function told(registry) {
  seed(registry, (tx) => tx.run("UPDATE session SET state = 'active' WHERE address = 'S1'"));
  evaluate(registry);
  return registry.all("SELECT text FROM notice WHERE kind = 'interrupted'").map(({ text }) => text.split('\n')[0]);
}

test('a harness that the kill for lack of memory takes is told as most likely killed for that', MARGIN, async (t) => {
  await onHost(t, { session: '1G', total: '2G' }, async ({ registry, sessions: [session], play, open, next, live }) => {
    play(session, `
const { limits, say } = agent;
const found = limits();
say(found);
if (found.own[0] !== '${GB}') process.exit(1);
setTimeout(() => Buffer.alloc(1500 * 2 ** 20, 1), 2000); // the window has had a first look at the count
`);
    open(session);
    await next('S1');
    await until('the end of the harness', () => !live('S1'));
    assert.deepEqual(await told(registry), ['S1 no longer runs, or never started: its agent was most likely killed for lack of memory']);
  });
});

test('a harness killed long after a command of its session was, is told as any other', MARGIN, async (t) => {
  await onHost(t, { session: '1G', total: '2G' }, async ({ registry, sessions: [session], play, open, next, live }) => {
    play(session, `
const { limits, say, command, alloc } = agent;
const found = limits();
say(found);
if (found.own[0] !== '${GB}') process.exit(1);
say(await command(alloc(1500)));
setTimeout(() => process.kill(process.pid, 'SIGKILL'), 8000);
`);
    open(session);
    const [, first] = await next('S1', 2);
    assert.ok(killed(first), JSON.stringify(first));
    await until('the end of the harness', () => !live('S1'));
    assert.deepEqual(await told(registry), ['S1 no longer runs, or never started']);
  });
});
