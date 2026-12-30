// jorch is updated while its sessions work: nothing of them is stopped, none is left deaf, and what fails leaves all as it was. The
// folder that is updated is a clone made by the test, whose code everything runs, harness included.
import { PROJECT, gitBehind, run, seed } from '../helpers/repo.mjs';
import { stopAtEnd } from '../helpers/cleanup.mjs';
import { begun, ok, planText, refused, startProject, until } from '../helpers/e2e.mjs';
import {
  BACK, EDITS, HURRY, MOVE, SMALL, atCommit, beforeWrite, copiesIn, fileOf, leftIn, makeFolder, rowsIn, stopped,
} from '../helpers/update.mjs';
import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { VERSION } from '../../src/config.mjs';
import { identity, isAlive } from '../../src/hold.mjs';

const YES = 'Update it (Recommended)';
const ID = (address, attempt = 1) => ({ JORCH_SESSION: address, JORCH_ATTEMPT: String(attempt) });

const FILES = { 'jorch.json': JSON.stringify({ ...PROJECT, documents: ['docs/**'] }), 'p.md': planText() };
async function setUp(t) {
  const made = makeFolder(t);
  const project = await startProject(t, FILES, made.folder);
  await begun(project); // it would change the registry by itself
  const { state, O } = project;
  const sql = (query, ...values) => rowsIn(state, query, ...values);
  const own = {
    ...made, inFolder: made.git, ...project, sql, H: project.H,
    session: (address) => sql('SELECT * FROM session WHERE address = ?', address)[0],
    notices: (kind) => sql('SELECT * FROM notice WHERE kind = ? ORDER BY id', kind),
    // What the tests compare before and after a failure: the file of the registry, and where the folder is.
    all: () => [fileOf(state), made.place(), copiesIn(state), leftIn(state)],
    async yes(commit, harness = O) {
      const asked = JSON.parse(ok(await harness.jorch('gate', 'ask', 'update', commit)).stdout);
      await harness.answer(asked, YES);
      return asked.questions[0].question;
    },
    gate: () => sql("SELECT state, decision, executed FROM gate WHERE subject = 'update' ORDER BY id").map((row) => Object.values(row).join(' ')),
    // A run, S2, and a talk, S3, beside the orchestrator.
    async launchBoth() {
      await project.launch();
      ok(await project.H('talk', 'CHAT'));
      await begun(project);
    },
    // Every session at rest, its wait alive. Returns, for each, what an update must leave as it is.
    async rest(...addresses) {
      for (const address of addresses) await project.harness(address).endTurn();
      await until('a wait of each', () => addresses.every((address) => isAlive(own.session(address).listener)));
      return () => [project.fake.groups(), ...addresses.map((address) => {
        const { process: harness, listener, attempt, hooks } = own.session(address);
        return { address, harness, listener, attempt, hooks, lives: isAlive(harness) && isAlive(listener) };
      })];
    },
  };
  return own;
}
const heard = (harness, what) => until(`a wake-up with ${what}`, async () => (await harness.woken()).some((text) => what.test(text)));
const environ = (known) => Object.fromEntries(readFileSync(`/proc/${JSON.parse(known).pid}/environ`, 'utf8').split('\0')
  .map((entry) => [entry.split('=')[0], entry.slice(entry.indexOf('=') + 1)]));

test('a step of the schema beside a live run, a talk and an orchestrator: the same processes go on, act, and are woken by their waits', async (t) => {
  const project = await setUp(t);
  const { H, O, S, state, folder, fake, base, target, notices, sql, text } = project;
  const commit = target('schema 11', [EDITS.step, EDITS.sheet('talk')]);
  fake.listen(90_000);
  await O.type('go on');
  await project.launchBoth();
  const look = await project.rest('S1', 'S2', 'S3');
  const [before, was] = [look(), fileOf(state)];
  const armed = Date.now();

  const { stdout, stderr } = ok(await H('update', 'schema-11'));
  const [copy, ...more] = copiesIn(state);
  assert.deepEqual([stderr, more], ['', []]);
  assert.equal(stdout, `jorch ${VERSION} is updated to ${VERSION}, commit ${commit.slice(0, 12)}: the next command of each session runs it.
The registry goes from schema 10 to 11. Its copy of before: ${join(state, copy)}\n`);
  assert.match(copy, /^registry-10-\d{4}-\d\d-\d\dT[\d-]+Z\.db$/);
  assert.equal(statSync(join(state, copy)).mode & 0o777, 0o600);
  assert.ok(was.equals(readFileSync(join(state, copy))), 'the copy is the registry of before');
  assert.deepEqual([project.place(), leftIn(state)], [['', commit, ''], []]);
  assert.deepEqual(sql('SELECT schema, tool FROM meta'), [{ schema: 11, tool: VERSION }]);
  const [{ actor, object, detail }] = sql("SELECT * FROM event WHERE act = 'update'");
  assert.deepEqual([actor, object, JSON.parse(detail)], ['H', commit, { from: base, to: commit, schemas: [10, 11] }]);

  // Its sheet has changed: the talk alone is told, by the wait of before, which has the new code and the same end.
  await heard(project.harness('S3'), /^notice \d+: updated /);
  assert.deepEqual(notices('updated').map(({ recipient, object: it, text: words }) => [recipient, it, words]), [['S3', commit.slice(0, 12),
    `jorch is updated to ${commit.slice(0, 12)}, and your session sheet has changed
Next: read ${folder}/.claude/commands/talk.md whole: it replaces the one that you loaded`]]);
  await until('the waits replaced', () => ['S1', 'S2'].every((address) => environ(project.session(address).listener).JORCH_WAIT));
  assert.deepEqual(look().slice(0, 3), before.slice(0, 3), 'the same processes, waits included');
  const { end } = JSON.parse(environ(project.session('S1').listener).JORCH_WAIT);
  assert.ok(end > armed + 86_300_000 - 60_000 && end <= armed + 86_400_000, 'the end is the one of before');

  // Each acts again, and the wait of before wakes the orchestrator, which is idle.
  ok(await S.jorch('request', 'JORCH', 'question', '--file', text('which port?')));
  await heard(O, /^notice \d+: request Q1\n/);
  ok(await O.jorch('answer', '1', '--file', text('8080')));
  const talk = project.harness('S3');
  ok(await talk.jorch('note', 'hello', '--file', text('a fact')));
  const lines = ['Verdict: done', ...['Integration', 'SHA', 'Open points', 'Detail', 'Frictions', 'Review', 'Tests'].map((label) => `${label}: n/a`)];
  const report = () => talk.jorch('report', text(lines.join('\n')));
  const [{ id }] = notices('updated');
  refused(await report(), 'pending', new RegExp(`: notice ${id} \\(updated\\): jorch ack ${id}$`, 'm'));
  ok(await talk.jorch('ack', String(id)));
  ok(await report());
  assert.equal(project.session('S1').process, before[1].harness);
});

test('a wait that replaces itself ends when it would have ended, and does not count its time again', async (t) => {
  const { H, as, session, target } = await setUp(t);
  target('schema 11', [EDITS.step]);
  // It has 24 hours, that is 90000 s less the margin of an hour. They have passed, to the clock of what replaces it.
  const later = 'const now = Date.now; if (process.env.JORCH_WAIT) Date.now = () => now() + 86_400_000;';
  const env = { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(later)}` };
  const wait = as(ID('S1'))('wait', '--hook', '90000', env); // the orchestrator is in its first turn: nothing else arms one
  await until('the wait', () => isAlive(session('S1').listener));
  await pause(1500); // more than one look
  assert.equal(wait.child.exitCode, null);
  ok(await H('update', 'schema-11'));
  const { code, stdout, stderr } = await wait;
  assert.deepEqual([code, stdout, stderr], [2, '', 'nothing is pending, end your turn\n']);
});

test('a higher version alone, then a run launched by it: the waits of before go on, and deliver', async (t) => {
  const project = await setUp(t);
  const { H, O, S, state, fake, target, text, sql } = project;
  target('version', [EDITS.version]);
  fake.listen();
  await O.type('go on');
  ok(await H('talk', 'CHAT')); // S2
  await begun(project);
  const look = await project.rest('S1', 'S2');
  const before = look();
  const { stdout } = ok(await H('update', 'version'));
  assert.equal(stdout.startsWith(`jorch ${VERSION} is updated to 9.9.9, commit `), true, stdout);
  assert.match(stdout, /, commit \w+: .*\nThe registry is at schema 10\.\n$/);
  assert.deepEqual([copiesIn(state), look()], [[], before]);
  const { code, stdout: second, stderr } = await project.as(ID('S1'))('wait');
  assert.deepEqual([code, second, stderr, look()], [0, '', '', before], 'one wait for each session, still');
  ok(await H('gate', 'list'));
  assert.deepEqual(look(), before, 'nothing has a reason to be replaced yet');

  await O.type('launch it');
  await project.launch('p.md');
  await until('the wait of the talk replaced', () => environ(project.session('S2').listener).JORCH_WAIT);
  assert.deepEqual(sql('SELECT version FROM run'), [{ version: '9.9.9' }]);
  assert.deepEqual(look()[2], before[2]);
  ok(await O.jorch('request', 'S2', 'question', '--file', text('which port?')));
  await heard(S, /^notice \d+: request Q1\n/); // the harness of S2, here the talk
});

test('a hook and a wait held at the lock by an update, begun before it: the end of the turn is recorded, and the notice given', async (t) => {
  const project = await setUp(t);
  const { H, as, jorch, adapters, target, session, sql, text } = project;
  target('schema 11', [EDITS.step]);
  await project.launchBoth();
  const [{ harness_id: id, turn }] = [session('S2')];
  assert.equal(turn, 1);
  const input = JSON.stringify({ session_id: id, transcript_path: 'x', hook_event_name: 'Stop', background_tasks: [] });
  const hook = jorch(['hook'], { input, env: { JORCH_ADAPTERS: adapters, ...ID('S2'), ...beforeWrite('JORCH_HOOK_AGAIN') } });
  const held = await stopped(t, hook);
  // The orchestrator is in a turn: nothing of it arms a wait here. The one of the test has begun, and read the notice.
  ok(await as(ID('S3'))('request', 'JORCH', 'question', '--file', text('which port?')));
  const round = beforeWrite('JORCH_WAIT', 'SELECT * FROM notice WHERE handled = 0 AND recipient IN');
  const wait = as(ID('S1'))('wait', '--hook', '90000', round);
  const middle = await stopped(t, wait);

  const updating = H('update', 'schema-11', atCommit('SIGSTOP'));
  const update = await stopped(t, updating, { inside: true });
  held.goOn();
  middle.goOn();
  await pause(1500); // both ask for the lock
  assert.deepEqual([hook.child.exitCode, wait.child.exitCode], [null, null]);
  update.goOn();
  ok(await updating);
  const said = await hook;
  assert.deepEqual([said.code, said.stdout, said.stderr, session('S2').turn], [0, '', '', 0]);
  assert.equal(sql("SELECT * FROM event WHERE act = 'Stop' AND actor = 'S2'").length, 1);
  const { code, stderr } = await wait;
  assert.equal(code, 2);
  assert.match(stderr, /^notice \d+: request Q1\n/);
});

test('what is under way is waited for, each named once, then the update goes; one that never ends gives it up with nothing done', async (t) => {
  const project = await setUp(t);
  const { H, as, state, target, all, repo } = project;
  target('schema 11', [EDITS.step]);
  await project.launchBoth();
  await project.rest();
  const [me, far] = [identity(), Date.now() + 3_600_000];
  const change = (sql, ...values) => seed(project.registry(), (tx) => tx.run(sql, ...values));
  mkdirSync(join(state, 'push'), { recursive: true, mode: 0o700 });
  const push = (kept) => writeFileSync(join(state, 'push/repo.json'), JSON.stringify(kept));
  const free = (table, more = '') => change(`UPDATE ${table} SET holder = NULL, deadline = NULL${more}`);
  // A dead process, a deadline passed and a push whose limit is over hold nothing.
  change("UPDATE session SET holder = ?, deadline = ? WHERE address = 'S1'", JSON.stringify({ ...JSON.parse(me), starttime: 1 }), far);
  change("UPDATE session SET holder = ?, deadline = NULL WHERE address = 'S3'", JSON.stringify({ ...JSON.parse(me), starttime: 1 }));
  change(`INSERT INTO integration (session, run, state, head, holder, deadline) VALUES ('S2', 1, 'refused', 'x', ?, 5)`, me);
  push({ began: 5, ends: 6 });
  const cases = [
    ['a check of S2, or what OpenCode writes for it', () => change('UPDATE task SET holder = ?, deadline = ?', me, far), () => free('task')],
    ['a merge of S2', () => change("UPDATE integration SET state = 'requested', holder = ?, deadline = ?", me, far), () => free('integration')],
    ['the start of S3, or what clears a failed one', () => change("UPDATE session SET holder = ?, deadline = ? WHERE address = 'S3'", me, far),
      () => change("UPDATE session SET holder = NULL, deadline = NULL WHERE address = 'S3'")],
    ['the removal of the worktree of S2', () => change("UPDATE session SET holder = ?, deadline = NULL WHERE address = 'S2'", me),
      () => change("UPDATE session SET holder = NULL WHERE address = 'S2'")],
    ['a push of repo', () => push({ began: Date.now() - 1000, ends: far }), () => push({})],
  ];
  assert.equal(repo.endsWith('/repo'), true);
  for (const [name, hold, end] of cases) {
    hold();
    const before = all();
    const { code, stderr } = await as({})('update', 'schema-11', HURRY);
    assert.deepEqual([code, stderr], [3, `waits for ${name}
refused: in-progress: still under way after 60 minutes: ${name}. Nothing is changed: run it again later\n`]);
    assert.deepEqual(all(), before, name);
    end();
  }
  cases.forEach(([, hold]) => hold());
  const updating = H('update', 'schema-11');
  let said = '';
  updating.child.stderr.on('data', (words) => (said += words));
  for (const [name, , end] of cases) {
    await until(name, () => said.includes(`waits for ${name}\n`));
    await pause(1200);
    assert.deepEqual(project.sql('SELECT schema FROM meta'), [{ schema: 10 }], name);
    end();
  }
  const { stderr } = ok(await updating);
  assert.deepEqual(stderr.trim().split('\n').sort(), cases.map(([name]) => `waits for ${name}`).sort());
  assert.deepEqual(project.sql('SELECT schema FROM meta'), [{ schema: 11 }]);
});

test('an update asked to stop while it waits stops, and leaves nothing', async (t) => {
  const project = await setUp(t);
  const { H, state, target, all } = project;
  target('schema 11', [EDITS.step]);
  mkdirSync(join(state, 'push'), { recursive: true, mode: 0o700 });
  writeFileSync(join(state, 'push/repo.json'), JSON.stringify({ began: Date.now(), ends: Date.now() + 3_600_000 }));
  const before = all();
  for (const [signal, code] of [['SIGTERM', 143], ['SIGINT', 130], ['SIGHUP', 129]]) {
    const updating = H('update', 'schema-11');
    let said = '';
    updating.child.stderr.on('data', (words) => (said += words));
    await until('it says that it waits', () => said === 'waits for a push of repo\n');
    updating.child.kill(signal);
    assert.equal((await updating).code, code);
    assert.deepEqual(all(), before);
  }
});

test('a long reader is waited for, before anything is changed', async (t) => {
  const project = await setUp(t);
  const { H, state, target, all, place, base, inFolder } = project;
  const commit = target('schema 11', [EDITS.step]);
  const moves = () => inFolder('reflog', 'show', 'HEAD').split('\n').length;
  const before = moves();
  const db = new DatabaseSync(join(state, 'registry.db'), { timeout: 5000 }); // the hook of a turn that begins may be writing
  t.after(() => db.isOpen && db.close());
  db.exec('BEGIN');
  db.prepare('SELECT count(*) FROM session').get();
  const updating = H('update', commit);
  let said = '';
  updating.child.stderr.on('data', (words) => (said += words));
  await until('it says that it waits', () => said === 'waits for a process that reads the registry, or writes in it\n');
  assert.deepEqual([place(), all()[2], moves()], [['main', base, ''], [], before], 'the folder has not even moved and come back');
  db.exec('COMMIT');
  db.close();
  ok(await updating);
  assert.equal(place()[1], commit);
});

test('a switch that git refuses, a copy that fails and a COMMIT that fails: all as before, and the yes still holds', async (t) => {
  const project = await setUp(t);
  const { O, S, root, folder, as, target, all, yes, gate, place, base, sql } = project;
  const file = { 'new.txt': () => 'of the commit\n' };
  const commit = target('schema 11', [EDITS.step, file]);
  const broken = target('broken', [EDITS.broken]);
  await project.launch();
  await S.endTurn();
  const fails = async (id, why, env = {}) => {
    const before = all();
    refused(await as(ID('S1'))('update', id, env), 'update-failed', why);
    assert.deepEqual(all(), before);
  };

  await yes(broken);
  ok(await project.H('gate', 'list'));
  await fails(broken, /: FOREIGN KEY constraint failed\. Nothing is changed$/m);
  assert.deepEqual([gate(), place()], [['decided update 0'], ['main', base, '']]);
  project.inFolder('switch', '-q', '--detach', base); // without a branch, it goes back to its commit
  await fails(broken, /FOREIGN KEY/);
  project.inFolder('switch', '-q', 'main');

  await yes(commit);
  ok(await project.H('gate', 'list'));
  writeFileSync(join(folder, 'new.txt'), 'of somebody\n');
  await fails(commit, /untracked working tree files would be overwritten .*new\.txt/);
  assert.equal(readFileSync(join(folder, 'new.txt'), 'utf8'), 'of somebody\n');
  rmSync(join(folder, 'new.txt'));

  // The copy is there in part when it fails, as on a full disk.
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'cp'), '#!/bin/sh\nfor to; do :; done\necho part > "$to"\necho no space left >&2\nexit 1\n');
  chmodSync(join(bin, 'cp'), 0o700);
  const before = all();
  const failed = await as(ID('S1'))('update', commit, { PATH: `${bin}:${process.env.PATH}` });
  refused(failed, 'no-copy', /the registry is not upgraded, since it cannot be copied to .*: no space left$/m);
  assert.deepEqual(all(), before);

  assert.deepEqual(gate(), ['decided  0', 'decided update 0']);
  // The command starts the code of the new commit, which looks at the caller again, with the same environment.
  ok(await as({ ...ID('S1'), CLAUDE_CODE_SESSION_ID: 'not-known-yet' })('update', commit));
  assert.deepEqual([gate().at(-1), place(), sql('SELECT schema FROM meta')], ['decided update 1', ['', commit, ''], [{ schema: 11 }]]);
});

// git moves on and ends well all the same.
const FAULTS = {
  'a file cut short by a write error': {
    edit: { 'src/gates.mjs': (text) => `${text}// ${'x'.repeat(300_000)}\n` },
    env: (t) => gitBehind(t, `case "$*" in ${MOVE}) ${SMALL(200)};; esac`), // of 512 bytes: more than any other file has
    why: /: src\/gates\.mjs: error: unable to write file src\/gates\.mjs/,
  },
  'a folder that cannot be written': {
    skip: process.getuid() === 0 && 'root writes in it all the same',
    edit: { 'src/more.mjs': () => '// more\n' },
    hold: (folder) => chmodSync(join(folder, 'src'), 0o555),
    free: (folder) => chmodSync(join(folder, 'src'), 0o755),
    why: /: src\/more\.mjs, src\/registry\.mjs: error: unable to .*src\/registry\.mjs/,
  },
};
for (const [name, { skip = false, edit, env = () => ({}), hold, free, why }] of Object.entries(FAULTS)) {
  test(`${name}, in a move that git says is done: refused, all as before, and the same yes installs it later`, { skip }, async (t) => {
    const { O, H, S, folder, as, target, all, yes, gate, place, sql, inFolder, launch } = await setUp(t);
    const commit = target('schema 11', [EDITS.step, edit, { 'new/one.txt': () => 'one\n' }]);
    await launch();
    await S.endTurn();
    await yes(commit);
    ok(await H('gate', 'list'));
    const before = all();
    hold?.(folder);
    if (free) stopAtEnd(t, () => free(folder));
    const failed = await as(ID('S1'))('update', commit, env(t));
    free?.(folder);
    refused(failed, 'update-failed', new RegExp(`: git has not put the whole of ${commit.slice(0, 12)} in ${folder}${why.source}.*\\. Nothing is changed$`, 'm'));
    assert.equal(failed.stdout, '');
    assert.deepEqual([all(), inFolder('status', '--porcelain', '--ignored'), gate()], [before, '', ['decided update 0']]);
    ok(await O.jorch('update', commit));
    assert.deepEqual([place(), sql('SELECT schema FROM meta'), gate()], [['', commit, ''], [{ schema: 11 }], ['decided update 1']]);
    ok(await H('status'));
  });
}

test('a folder that cannot be put back after a failure: the message says so, why, and the command that puts it back', async (t) => {
  const { O, H, S, folder, as, target, all, yes, gate, place, base, inFolder, launch } = await setUp(t);
  const broken = target('broken', [EDITS.broken]);
  await launch();
  await S.endTurn();
  await yes(broken);
  ok(await H('gate', 'list'));
  // As a full disk would do: git moves the folder, then no longer.
  const full = gitBehind(t, `case "$*" in ${BACK}) echo no space left >&2; exit 128;; esac`);
  for (const [former, given] of [['main', "'main'"], [`--detach ${base}`, `--detach ${base}`]]) { // on its branch, then without one
    inFolder('switch', '-q', ...former.split(' '));
    const [file, before, ...left] = all();
    const { code, stderr } = await as(ID('S1'))('update', broken, full);
    const back = `git -C '${folder}' switch --discard-changes ${given}`;
    const why = `git -c core.hooksPath=/dev/null switch --quiet --discard-changes ${former} failed in ${folder}: no space left`;
    assert.deepEqual([code, stderr], [3, 'refused: update-failed: FOREIGN KEY constraint failed. '
      + `The folder could not be put back, and nothing else is changed: ${why}. Once the cause is gone: ${back}\n`]);
    assert.deepEqual([all(), gate()], [[file, ['', broken, ''], ...left], ['decided update 0']]);
    ok(await run('sh', ['-c', back]));
    assert.deepEqual(place(), before);
  }
  refused(await O.jorch('update', broken), 'update-failed', /: FOREIGN KEY constraint failed\. Nothing is changed$/m); // the yes still holds
});

test('an update killed between the move of the folder and the COMMIT is finished on the same yes, and what came meanwhile is not lost', async (t) => {
  const project = await setUp(t);
  const { H, O, as, jorch, adapters, state, base, target, yes, gate, place, sql, session, notices, text } = project;
  const commit = target('schema 11', [EDITS.step]);
  await project.launchBoth();
  // A framing at work; then a talk that has reported and one whose harness is dead, which are not to be told of their sheet.
  ok(await H('frame', 'NEED', 'read the logs'));
  ok(await H('talk', 'OVER'));
  ok(await H('talk', 'GONE'));
  await begun(project);
  const labels = ['Integration', 'SHA', 'Open points', 'Detail', 'Frictions', 'Review', 'Tests'].map((label) => `${label}: n/a`);
  ok(await project.harness('S5').jorch('report', text(['Verdict: done', ...labels].join('\n'))));
  await project.dies('S6');
  await yes(commit);
  ok(await H('gate', 'list'));
  ok(await as(ID('S2'))('request', 'S3', 'question', '--file', text('which port?')));
  const killed = await as(ID('S1'))('update', commit, atCommit('SIGKILL'));
  assert.deepEqual([killed.code, killed.stdout, place()], [1, '', ['', commit, '']]);
  assert.deepEqual([sql('SELECT schema FROM meta'), leftIn(state), gate()], [[{ schema: 10 }], [], ['decided update 0']]);

  // The code is new, the registry old, and a run is live.
  refused(await H('status'), 'live-run', /the human upgrades it at once, and ends none, with: jorch update HEAD$/m);
  refused(await O.jorch('status'), 'live-run');
  const input = JSON.stringify({ session_id: session('S2').harness_id, transcript_path: 'x', hook_event_name: 'Stop', background_tasks: [] });
  const hook = jorch(['hook'], { input, env: { JORCH_ADAPTERS: adapters, ...ID('S2') } });
  const wait = as(ID('S3'))('wait', '--hook', '90000');
  await pause(3000);
  assert.deepEqual([hook.child.exitCode, wait.child.exitCode], [null, null]);

  const { stdout } = ok(await O.jorch('update', commit));
  assert.match(stdout, /^The registry goes from schema 10 to 11\. Its copy of before: /m);
  assert.match(stdout, /^If a command of this version is not found: npm link once more, in /m);
  assert.deepEqual([sql('SELECT schema FROM meta'), gate(), copiesIn(state).length], [[{ schema: 11 }], ['decided update 1'], 2]);
  await hook;
  assert.equal(session('S2').turn, 0);
  const { code, stderr } = await wait;
  assert.equal(code, 2);
  assert.match(stderr, /: request Q1\n/);
  // Nobody knows which sheets have changed: each is told, once, whatever the number of updates to this commit.
  const told = () => notices('updated').map(({ recipient, text: words }) => `${recipient} ${/may have changed\nNext: read .*\/(\w+\.md) whole/.exec(words)?.[1]}`);
  const expected = ['S1 orchestrate.md', 'S2 run.md', 'S3 talk.md', 'S4 frame.md'];
  assert.deepEqual(told(), expected);
  ok(await H('update', 'HEAD'));
  assert.deepEqual(told(), expected);
  assert.notEqual(base, commit);
  // The next one ends the notice of the former: the sheet to read is the last.
  const last = target('one more sheet', [EDITS.sheet('talk')], commit);
  ok(await H('update', last));
  assert.deepEqual(notices('updated').filter(({ recipient }) => recipient === 'S3').map(({ object, handled }) => [object, handled]),
    [[commit.slice(0, 12), 1], [last.slice(0, 12), 0]]);
  assert.equal(notices('updated').length, 5);
});

test('new hooks: the question and the command name each open session, the orchestrator that runs it too, and each acts once resumed', async (t) => {
  const project = await setUp(t);
  const { H, O, S, target, yes, fake, session } = project;
  const commit = target('hooks 8', [EDITS.step, EDITS.hooks, { 'package.json': (text) => text.replace('"bin": {', '"bin": {\n    "jorch-more": "src/cli.mjs",') }]);
  await project.launchBoth();
  assert.equal(await yes(commit), `Update jorch to ${commit.slice(0, 12)}, version ${VERSION}?
  > hooks 8
Commits since the one installed, ${project.base.slice(0, 12)}: 1. The newest:
  > hooks 8
Open sessions, none of which is stopped: 3.
The registry goes from schema 10 to 11: update first what reads it, such as the console.
Its hooks are new. To act again, each of these needs its window closed, then a resume: S1, S2, S3.`);
  const before = fake.groups();
  const { stdout } = ok(await O.jorch('update', commit)); // in the very turn of the yes, which nothing has judged yet
  const named = stdout.split('\n').slice(2, -1);
  assert.deepEqual([named[0], ...named.slice(1).map((line) => line.replace(/, or if that fails: .*--replace$/, ''))], [
    'Its hooks are new, and these sessions can do nothing before they are resumed:',
    'S1 JORCH: the human closes its window, then runs: jorch resume S1',
    'S2 HELLO: close its window, then jorch resume S2', 'S3 CHAT: close its window, then jorch resume S3',
    `The commands of this version are not the same: npm link once more, in ${project.folder}`]);
  assert.deepEqual([fake.groups(), ['S1', 'S2', 'S3'].map((address) => session(address).hooks)], [before, [7, 7, 7]]);
  const act = (harness) => harness.jorch('note', 'hello', '--file', project.text('a fact'));
  for (const [address, harness] of [['S1', O], ['S2', S], ['S3', project.harness('S3')]]) {
    refused(await act(harness), 'old-hooks', new RegExp(`jorch resume ${address}`));
    await harness.die();
    await until(`the end of ${address}`, () => !isAlive(session(address).process));
    ok(await H('resume', address));
    ok(await act(harness));
    assert.equal(session(address).hooks, 8);
  }
});

test('without the yes of the human to this very commit, not used yet, by the orchestrator: refused, and nothing moves', async (t) => {
  const project = await setUp(t);
  const { H, O, S, target, all, yes, gate, place, sql } = project;
  const [commit, other] = [target('schema 11', [EDITS.step]), target('other', [EDITS.step, EDITS.version])];
  await project.launchBoth();
  const no = async (harness, id, code, why) => {
    const before = all();
    refused(await harness.jorch('update', id), code, why);
    assert.deepEqual(all(), before);
  };
  const none = new RegExp(`their yes to this very commit, used once: jorch gate ask update ${commit}$`, 'm');
  await no(O, commit, 'human-only', none);
  // The code of the commit looks too, and nothing of it runs before the installed one has.
  const direct = [join(project.source, 'src/cli.mjs'), 'update', commit, '--into', project.folder];
  const env = { JORCH_STATE_DIR: project.state, JORCH_ADAPTERS: project.adapters, ...ID('S1') };
  refused(await run(process.execPath, direct, { env }), 'human-only', none);
  const ran = join(project.root, 'ran');
  const spy = target('spy', [{ 'src/commands/update.mjs': (text) => `(await import('node:fs')).writeFileSync('${ran}', '');\n${text}` }]);
  await no(O, spy, 'human-only');
  assert.equal(existsSync(ran), false);
  await yes(other);
  ok(await H('gate', 'list'));
  await no(O, 'schema-11', 'human-only', none);
  // A later question ends the former yes, whatever comes of it.
  const asked = JSON.parse(ok(await O.jorch('gate', 'ask', 'update', 'schema-11')).stdout);
  await no(O, other, 'human-only');
  await O.answer(asked, 'Not now');
  ok(await H('gate', 'list'));
  await no(O, commit, 'human-only');
  await yes(commit);
  ok(await H('gate', 'list'));
  assert.deepEqual(gate(), ['decided  0', 'decided  0', 'decided update 0']);
  await no(S, commit, 'not-orchestrator');
  await no(project.harness('S3'), commit, 'not-orchestrator');
  ok(await O.jorch('update', commit));
  assert.equal(gate().at(-1), 'decided update 1');
  assert.equal(sql("SELECT * FROM event WHERE act = 'update'")[0].actor, 'S1');
  const [notice] = sql("SELECT * FROM notice WHERE kind = 'gate-decided' ORDER BY id DESC");
  assert.match(notice.text, new RegExp(`Next: run jorch update ${commit}, in the background: it may wait$`));
  assert.equal(notice.handled, 1);
  await no(O, commit, 'human-only');
  // The human needs none. What they install uses the yes to this commit, and to no other.
  const third = target('third', [EDITS.step]);
  await yes(third);
  ok(await H('gate', 'list'));
  ok(await H('update', other));
  assert.deepEqual([place()[1], gate().at(-1)], [other, 'decided update 0']);
  ok(await H('update', third));
  assert.deepEqual([place()[1], gate().at(-1)], [third, 'decided update 1']);
});

test('a yes that nothing proves yet installs nothing; judged after a later question, it is over', async (t) => {
  const project = await setUp(t);
  const { H, O, state, target, all, yes, gate, sql, session } = project;
  const [commit, other] = [target('schema 11', [EDITS.step]), target('other', [EDITS.step, EDITS.version])];
  // The hook of the question tool has the answer of the human, and the row that says who gave it is not written.
  const asked = JSON.parse(ok(await O.jorch('gate', 'ask', 'update', commit)).stdout);
  const result = { ...asked, answers: { [asked.questions[0].question]: YES }, annotations: {} };
  const { harness_id: id } = session('S1');
  const call = { tool_name: 'AskUserQuestion', tool_input: asked, tool_response: result, tool_use_id: 'toolu_late' };
  const path = join(state, 'fake', `${id}.jsonl`);
  const input = JSON.stringify({ session_id: id, transcript_path: path, hook_event_name: 'PostToolUse', ...call });
  ok(await project.jorch(['hook'], { input, env: { JORCH_ADAPTERS: project.adapters, ...ID('S1') } }));
  const before = all();
  const { code, stderr } = await O.jorch('update', commit);
  assert.deepEqual([code, stderr], [3, 'refused: answered: the answer to G1 is not judged yet: run this again\n']);
  refused(await O.jorch('update', other), 'answered', /the answer to G1 /);
  assert.deepEqual([all(), gate()], [before, ['asked  0']]);

  ok(await O.jorch('gate', 'ask', 'update', other));
  const message = { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_late', content: 'answered' }] };
  const permissionDecision = { decision: 'accept', source: 'user_temporary' };
  const row = { sessionId: id, timestamp: new Date().toISOString(), type: 'user', message, toolUseResult: result, permissionDecision };
  appendFileSync(path, `${JSON.stringify(row)}\n`);
  ok(await H('gate', 'list'));
  assert.deepEqual(gate(), ['decided update 0', 'asked  0']);
  assert.deepEqual(sql("SELECT object, handled, text FROM notice WHERE kind = 'gate-decided'"),
    [{ object: 'G1', handled: 1, text: `G1 (arbitration, S1): "${YES}"\nNext: nothing to do` }]);
  refused(await O.jorch('update', commit), 'human-only', /used once: jorch gate ask update /);
  await yes(commit);
  ok(await O.jorch('update', commit));
  assert.deepEqual(gate(), ['decided  0', 'lapsed  0', 'decided update 1']);
});

test('a yes to an update is no decision on a run or a role: the orchestrator hands over, and the next one carries it out', async (t) => {
  const project = await setUp(t);
  const { H, O, S, target, yes, sql, text } = project;
  const commit = target('schema 11', [EDITS.step]);
  await yes(commit);
  ok(await H('gate', 'list'));
  ok(await O.jorch('handover', '--note', text('Look at the parser.')));
  await O.endTurn();
  ok(await S.jorch('takeover'));
  assert.deepEqual(sql("SELECT recipient, handled FROM notice WHERE kind = 'gate-decided'"), [{ recipient: 'S0', handled: 0 }]);
  refused(await O.jorch('update', commit), 'relieved');
  ok(await S.jorch('update', commit));
  assert.deepEqual(sql('SELECT schema FROM meta'), [{ schema: 11 }]);
  const again = JSON.parse(ok(await S.jorch('gate', 'ask', 'update', 'HEAD')).stdout);
  assert.match(again.questions[0].question, /^Open sessions, none of which is stopped: 1\.$/m); // not the relieved one
  ok(await H('close', 'S1'));
});
