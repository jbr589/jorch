// The mark by which the conversation of a closed session leaves the lists of Claude Code. Only `jorch` commands, and the fake
// harness, which takes the mark off at a prompt as the real one does.
import { begun, ok, refused, startProject, until } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const folderOf = (path) => path.replace(/\.jsonl$/, '');
const fileOf = (path) => join(folderOf(path), 'archived.json');
// Null: there is no mark at all.
const markOf = (path) => (existsSync(fileOf(path)) ? JSON.parse(readFileSync(fileOf(path), 'utf8')).archived : null);
// As the human brings one back from the archive, in another window.
const bringBack = (path) => writeFileSync(fileOf(path), JSON.stringify({ archived: false, at: new Date().toISOString(), by: 'cli' }));

// As the harness writes them before the first prompt: a notice, then the calls of tools of the turn that it opens.
function putNotice(path) {
  const user = (content, more) => ({ type: 'user', message: { role: 'user', content }, ...more });
  const call = (id) => [
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: {} }] } },
    user([{ type: 'tool_result', tool_use_id: id, content: 'ok' }], { toolUseResult: {}, sourceToolAssistantUUID: id }),
  ];
  const origin = { kind: 'task-notification', producer: 'session-task' };
  const notice = user('<task-notification>\n<summary>Stop hook feedback</summary>', { origin, promptSource: 'system' });
  const rows = [notice, ...call('toolu_1'), ...call('toolu_2')];
  const bytes = readFileSync(path, 'utf8');
  const { timestamp } = JSON.parse(bytes.split('\n')[0]); // the harness has started: the time of the prompt, as nearly
  writeFileSync(path, rows.map((row) => `${JSON.stringify({ timestamp, ...row })}\n`).join('') + bytes);
}

async function setUp(t) {
  const project = await startProject(t);
  await begun(project);
  return {
    ...project,
    // The conversations of a session, the first one first.
    paths: async (address) => (await project.rows('transcript')).filter(({ session }) => session === address).map(({ path }) => path),
    marks: async (address) => (await project.rows('transcript')).filter(({ session }) => session === address)
      .map(({ path }) => markOf(path)),
    async talk(address = 'S2', name = 'CHAT') {
      ok(await project.H('talk', name));
      await begun(project);
      return project.harness(address);
    },
    replace: () => project.H('start', project.repo, '--permission-mode', 'manual', '--replace'),
    async handOver(from, to) {
      const harness = project.harness(from);
      ok(await harness.jorch('handover', '--note', project.text('Go on.')));
      await harness.endTurn();
      await begun(project);
      return project.harness(to);
    },
  };
}

// A conversation of the human: its first row has no origin, and jorch has sent nothing there.
function ofTheHuman(project) {
  const id = randomUUID();
  const path = join(project.state, 'fake', `${id}.jsonl`);
  writeFileSync(path, `${JSON.stringify({ type: 'user', message: { role: 'user', content: 'my own words' } })}\n`);
  return { id, path };
}

test('the closure of a run marks its conversation as Claude Code does, and writes nothing else', async (t) => {
  const project = await setUp(t);
  await project.launch();
  await project.finish();
  const [path] = await project.paths('S2');
  assert.equal(markOf(path), null, 'an open session has no mark');
  const bytes = readFileSync(path);
  const { stderr } = ok(await project.O.jorch('close', 'S2'));
  assert.doesNotMatch(stderr, /warning/);
  const mark = JSON.parse(readFileSync(fileOf(path), 'utf8'));
  assert.deepEqual(mark, { archived: true, at: new Date(mark.at).toISOString(), by: 'sdk' });
  assert.deepEqual(readFileSync(path), bytes);
  assert.deepEqual(await project.marks('S1'), [null]);
});

test('a conversation that begins with a notice of the harness is marked and counted', async (t) => {
  const project = await setUp(t);
  await (await project.talk()).spend({ usd: 1 });
  const [path] = await project.paths('S2');
  putNotice(path);
  const { stdout } = ok(await project.H('abandon', 'S2'));
  assert.deepEqual(await project.marks('S2'), [true]);
  assert.match(stdout, /\nused: \d+ min, 1\.00 \$\n$/);
});

test('an abandon marks the conversation, but not when the harness cannot be stopped', async (t) => {
  const project = await setUp(t);
  await project.talk();
  project.fake.set({ stuck: 'S2' });
  assert.notEqual((await project.H('abandon', 'S2')).code, 0);
  assert.deepEqual(await project.marks('S2'), [null]);
  project.fake.set({});
  ok(await project.H('abandon', 'S2'));
  assert.deepEqual(await project.marks('S2'), [true]);
});

test('a conversation that jorch did not begin for this session is not marked, and a branch of its own is', async (t) => {
  const project = await setUp(t);
  const first = await project.talk();
  await project.talk('S3', 'OTHER');
  const [own] = await project.paths('S2');
  const [other] = await project.paths('S3');
  const human = ofTheHuman(project);
  const branch = { id: randomUUID() };
  branch.path = join(dirname(own), `${branch.id}.jsonl`);
  writeFileSync(branch.path, readFileSync(own));
  for (const id of [human.id, other.slice(dirname(other).length + 1, -'.jsonl'.length), branch.id]) await first.switchTo(id);
  ok(await project.H('abandon', 'S2'));
  assert.deepEqual([own, human.path, other, branch.path].map(markOf), [true, null, null, true]);
  ok(await project.H('abandon', 'S3'));
  assert.equal(markOf(other), true, 'at the closure of the session that began it');
});

for (const [name, leave] of [
  ['/resume of a conversation whose first row has no origin', async (project, talk) => talk.switchTo(ofTheHuman(project).id)],
  ['/clear', (project, talk) => talk.clear(true)],
]) {
  test(`after ${name}, a prompt of jorch there does not make it its own`, async (t) => {
    const project = await setUp(t);
    await leave(project, await project.talk());
    await project.dies('S2');
    ok(await project.O.jorch('resume', 'S2'));
    await begun(project);
    const [own, left] = await project.paths('S2');
    assert.match(readFileSync(left, 'utf8'), /You are session S2 of jorch, resumed/);
    // A notice before each: only what follows it tells them apart.
    [own, left].forEach(putNotice);
    ok(await project.H('abandon', 'S2'));
    assert.deepEqual([markOf(own), markOf(left)], [true, null]);
  });
}

test('nothing is made for a conversation that is gone, and one that cannot be read gives no warning', async (t) => {
  const project = await setUp(t);
  await project.talk();
  await project.talk('S3', 'OTHER');
  const [[gone], [garbled]] = [await project.paths('S2'), await project.paths('S3')];
  rmSync(gone);
  writeFileSync(garbled, `not a row\n${readFileSync(garbled, 'utf8')}`);
  for (const address of ['S2', 'S3']) assert.equal(ok(await project.H('abandon', address)).stderr, '');
  assert.deepEqual([existsSync(folderOf(gone)), existsSync(folderOf(garbled))], [false, false]);
});

test('a mark that cannot be written gives one warning, and the closure stands', async (t) => {
  const project = await setUp(t);
  await project.talk();
  const [path] = await project.paths('S2');
  writeFileSync(folderOf(path), '');
  const { stdout, stderr } = ok(await project.H('abandon', 'S2'));
  assert.match(stdout, /^S2 is closed/);
  assert.match(stderr, /^warning: S2 is closed, but its conversation is not marked as archived: .*EEXIST.*\n$/);
  assert.equal((await project.session()).state, 'closed');
});

test('a closure killed before the mark is finished by the same command, as for any session closed without it', async (t) => {
  const project = await setUp(t);
  await project.talk();
  assert.equal((await project.H('abandon', 'S2', { POINT: 'archive:SIGKILL' })).signal, 'SIGKILL');
  assert.equal((await project.session()).state, 'closed');
  assert.deepEqual(await project.marks('S2'), [null]);
  ok(await project.H('close', 'S2'));
  assert.deepEqual(await project.marks('S2'), [true]);
});

test('a session reopened while a closure is about to mark it gets no mark', async (t) => {
  const project = await setUp(t);
  await (await project.talk()).endTurn();
  ok(await project.H('abandon', 'S2'));
  const [path] = await project.paths('S2');
  bringBack(path);
  const closing = project.H('close', 'S2', { POINT: 'archive:SIGSTOP' });
  await until('the pause of the closure', () => / T /.test(readFileSync(`/proc/${closing.child.pid}/stat`, 'utf8')));
  ok(await project.H('reopen', 'S2'));
  await begun(project);
  closing.child.kill('SIGCONT');
  ok(await closing);
  assert.equal(markOf(path), false);
});

test('a run taken over is marked by its transfer only: brought back, it stays so until the next close of it', async (t) => {
  const project = await setUp(t);
  await project.launch();
  await begun(project);
  const next = await project.handOver('S2', 'S3');
  assert.deepEqual(await project.marks('S2'), [null]);
  ok(await next.jorch('takeover'));
  const [path] = await project.paths('S2');
  assert.equal(markOf(path), true);
  bringBack(path);
  ok(await next.jorch('takeover'));
  ok(await project.H('status'));
  await project.talk('S4');
  ok(await project.H('abandon', 'S4'));
  ok(await project.replace());
  assert.equal(markOf(path), false);
  ok(await project.H('close', 'S2'));
  assert.equal(markOf(path), true);
});

test('a relieved orchestrator is marked once it is closed, not before', async (t) => {
  const project = await setUp(t);
  const next = await project.handOver('S1', 'S2');
  ok(await next.jorch('takeover'));
  const [path] = await project.paths('S1');
  assert.equal(existsSync(folderOf(path)), false, 'nothing is made for a session that is not closed');
  ok(await project.H('close', 'S1'));
  assert.deepEqual(await project.marks('S1'), [true]);
});

test('the incoming session of a handover given up is marked, and the outgoing one is not', async (t) => {
  const project = await setUp(t);
  await project.handOver('S1', 'S2');
  await project.dies('S2');
  ok(await project.H('status'));
  assert.equal((await project.session()).state, 'closed');
  assert.deepEqual([await project.marks('S1'), await project.marks('S2')], [[null], [true]]);
});

test('--replace marks the orchestrator that it replaces, and no former one, also when the new start fails', async (t) => {
  const project = await setUp(t);
  ok(await project.replace());
  await begun(project);
  const [former] = await project.paths('S1');
  assert.equal(markOf(former), true);
  bringBack(former);
  project.fake.set({ start: 'die' });
  refused(await project.replace(), 'start-failed');
  assert.deepEqual([markOf(former), await project.marks('S2')], [false, [true]]);
  ok(await project.H('close', 'S1'));
  assert.equal(markOf(former), true);
});

test('--replace marks nothing when the former harness cannot be stopped', async (t) => {
  const project = await setUp(t);
  project.fake.set({ stuck: 'S1' });
  assert.notEqual((await project.replace()).code, 0);
  assert.equal((await project.session('S1')).state, 'closed');
  assert.deepEqual(await project.marks('S1'), [null]);
});

test('a reopened session goes on in its last conversation, unmarked; its next closure, or a failed reopening, marks it', async (t) => {
  const project = await setUp(t);
  const talk = await project.talk();
  await talk.clear();
  await talk.type('another subject');
  ok(await project.H('abandon', 'S2'));
  const [first, last] = await project.paths('S2');
  // The one begun by /clear is not one of jorch: the human archives it.
  assert.deepEqual([markOf(first), markOf(last)], [true, null]);
  ok(await project.H('reopen', 'S2'));
  await begun(project);
  assert.equal(markOf(first), true, 'the one that was left keeps its mark');
  ok(await project.H('abandon', 'S2'));

  const only = await project.talk('S3', 'ONLY');
  await only.endTurn();
  ok(await project.H('abandon', 'S3'));
  const [path] = await project.paths('S3');
  ok(await project.H('reopen', 'S3'));
  await begun(project);
  assert.equal(markOf(path), false);
  ok(await project.H('abandon', 'S3'));
  assert.equal(markOf(path), true);
  bringBack(path);
  project.fake.set({ start: 'die' });
  refused(await project.H('reopen', 'S3'), 'start-failed');
  assert.equal(markOf(path), true);
});
