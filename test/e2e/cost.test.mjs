// What a closed session has cost, by the commands alone, with the fake harness: it leaves the row of the real one at a polite stop,
// and none when it is killed. How a conversation is read, and what is said of it, is in test/cost.test.mjs.
import { WORK, begun, ok, planText, startProject, until } from '../helpers/e2e.mjs';
import { seed } from '../helpers/repo.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const AN_HOUR = 60 * 60_000;
const costOf = async (project, address = 'S2') => JSON.parse((await project.session(address)).cost);
const paused = (command) =>
  until('the pause of the command', () => / T /.test(readFileSync(`/proc/${command.child.pid}/stat`, 'utf8')));
// The last line that a closure prints, without its time.
const used = ({ stdout }) => /\nused: \d+ min, (.*)\n$/.exec(stdout)?.[1];

async function setUp(t, plans) {
  const project = await startProject(t, plans);
  await begun(project);
  return {
    ...project,
    async talk(address = 'S2', name = 'CHAT') {
      ok(await project.H('talk', name));
      await begun(project);
      return project.harness(address);
    },
    async reopen(address = 'S2') {
      ok(await project.H('reopen', address));
      await begun(project);
    },
    replace: (more = {}) => project.H('start', project.repo, '--permission-mode', 'manual', '--replace', more),
    costs: async () => (await project.rows('session')).map(({ cost }) => cost && JSON.parse(cost).usd),
    acts: async () => (await project.rows('event')).filter(({ act }) => act === 'cost').map(({ object, detail }) => `${object} ${detail}`),
  };
}

test('the closure of a run ends with its line, agents included, against the estimate of the revision that ran', async (t) => {
  const project = await setUp(t, { 'p.md': planText('hello', { level: ['estimate: 40 min, 3 $'] }) });
  const { O, S } = project;
  await project.launch();
  await begun(project);
  await S.spend({ usd: 1.1 });
  await S.spend({ usd: 3, agent: true, model: 'agent', written: 5000 });
  await project.finish();
  project.commitOnTrunk({ 'p.md': planText('hello', { level: ['estimate: 90 min, 9 $'] }) });
  // The run began two hours before the closure, and reported one hour before it.
  seed(project.registry(), (tx) => {
    tx.run("UPDATE event SET at = at - ? WHERE act = 'launch'", 2 * AN_HOUR);
    tx.run('UPDATE report SET at = at - ?', AN_HOUR);
  });
  const { stdout } = ok(await O.jorch('close', 'S2'));
  assert.equal(stdout, 'S2 is closed\nused: 60 min, 4.10 $; estimated 40 min, 3 $\n');
  assert.deepEqual(await costOf(project), { usd: 4.1, models: { small: 1.1, agent: 3 }, whole: true });
  assert.equal(ok(await O.jorch('close', 'S2')).stdout, stdout, 'closed again, the same');
  assert.deepEqual(await project.acts(), ['S2 {"kept":true}'], 'read once');
  assert.equal(ok(await project.H('cost')).stdout, 'S2 HELLO: used: 60 min, 4.10 $; estimated 40 min, 3 $\n');
});

test('an abandoned talk, a framing and a former orchestrator have the first half of the line', async (t) => {
  const project = await setUp(t, { 'p.md': planText(), 'jorch.json': JSON.stringify({
    prepare: ['true'], test: { command: ['true'], match: ['test/**'] }, notCode: ['docs/**'], documents: ['docs/**'] }) });
  const { H, O } = project;
  await (await project.talk()).spend({ usd: 0.5 });
  assert.match(ok(await H('abandon', 'S2')).stdout, /^S2 is closed\. [^\n]+\nused: \d+ min, 0\.50 \$\n$/);
  ok(await H('frame', 'NEED', 'a need'));
  await begun(project);
  await project.harness('S3').spend({ usd: 0.7 });
  assert.equal(used(ok(await H('abandon', 'S3'))), '0.70 $');
  await O.spend({ usd: 2 });
  ok(await O.jorch('handover', '--note', project.text('Go on.')));
  await O.endTurn();
  await begun(project);
  ok(await project.harness('S4').jorch('takeover'));
  assert.match(ok(await H('close', 'S1')).stdout, /^S1 is closed: its conversation is kept\nused: \d+ min, 2\.00 \$\n$/);
});

test('a session that lives is not read, nor is one recorded as closed whose processes are still there', async (t) => {
  const project = await setUp(t);
  const { H, O } = project;
  await O.spend({ usd: 2 });
  await (await project.talk()).spend({ usd: 1 });
  assert.equal(ok(await H('cost')).stdout, 'no session is closed\n');
  assert.deepEqual([await project.costs(), await project.acts()], [[null, null], []]);

  // The former orchestrator is closed before its stop.
  const starting = project.replace({ POINT: 'stop:SIGSTOP' });
  await paused(starting);
  assert.equal((await project.session('S1')).state, 'closed');
  assert.match(ok(await H('cost')).stdout, /^S1 JORCH: used: \d+ min, amount not read yet\n$/);
  assert.match(used(ok(await H('abandon', 'S2'))), /^1\.00 \$$/);
  assert.equal((await project.session('S1')).cost, null);
  const goesOn = setInterval(() => starting.child.kill('SIGCONT'), 50); // it stops itself before each stop
  ok(await starting.finally(() => clearInterval(goesOn)));
  assert.deepEqual((await project.costs()).slice(0, 2), [null, 1], 'a start reads none');
  assert.match(ok(await H('cost')).stdout, /\nS1 JORCH: used: \d+ min, 2\.00 \$\n$/);
});

test('a closure killed before it keeps the cost has ended all the same; the next closure, or jorch cost, keeps it', async (t) => {
  const project = await setUp(t);
  const killed = async (address, usd) => {
    await (await project.talk(address)).spend({ usd });
    assert.equal((await project.H('abandon', address, { POINT: 'cost:SIGKILL' })).signal, 'SIGKILL');
    assert.deepEqual([(await project.session(address)).state, await costOf(project, address)], ['closed', null]);
  };
  await killed('S2', 1);
  await project.talk('S3');
  ok(await project.H('abandon', 'S3'));
  assert.equal((await costOf(project, 'S2')).usd, 1);
  await killed('S4', 3);
  assert.match(ok(await project.H('cost')).stdout, /^S4 CHAT: used: \d+ min, 3\.00 \$\n/);
  assert.equal((await costOf(project, 'S4')).usd, 3);
});

test('a reopening erases the figure; the next closure gives the new amount, without a time nor an estimate', async (t) => {
  const project = await setUp(t);
  const { H, O, S } = project;
  await project.launch();
  await begun(project);
  await S.spend({ usd: 1 });
  await project.finish();
  assert.equal(used(ok(await O.jorch('close', 'S2'))), '1.00 $; no estimate');
  await project.reopen();
  assert.equal(await costOf(project), null);
  await S.spend({ usd: 2 });
  assert.match(ok(await H('abandon', 'S2')).stdout, /\nused: 3\.00 \$; reopened\n$/);
  assert.equal((await costOf(project)).usd, 3);
});

test('a reopening between the reading and the writing leaves no figure, even once the session is closed again', async (t) => {
  const project = await setUp(t);
  const { H, S } = project;
  await (await project.talk()).spend({ usd: 1 });
  const closing = H('abandon', 'S2', { POINT: 'cost:SIGSTOP' });
  await paused(closing);
  await project.reopen();
  closing.child.kill('SIGCONT');
  assert.doesNotMatch(ok(await closing).stdout, /used:/, 'it is closed no more: nothing is said of it');
  assert.deepEqual([(await project.session()).state, await costOf(project)], ['active', null]);

  await S.spend({ usd: 1 });
  const again = H('abandon', 'S2', { POINT: 'cost:SIGSTOP' });
  await paused(again);
  await project.reopen();
  await S.spend({ usd: 5 });
  assert.equal((await H('abandon', 'S2', { POINT: 'cost:SIGKILL' })).signal, 'SIGKILL');
  again.child.kill('SIGCONT');
  assert.match(ok(await again).stdout, /\nused: amount not read yet; reopened\n$/);
  assert.equal(await costOf(project), null);
  assert.deepEqual(await project.acts(), Array(2).fill('S2 {"kept":false}'));
  assert.match(ok(await H('cost')).stdout, /^S2 CHAT: used: 7\.00 \$; reopened\n$/);
});

test('two jorch cost at once give one figure', async (t) => {
  const project = await setUp(t);
  const { H } = project;
  await (await project.talk()).spend({ usd: 1 });
  assert.equal((await H('abandon', 'S2', { POINT: 'cost:SIGKILL' })).signal, 'SIGKILL');
  const [path] = (await project.rows('transcript')).filter(({ session }) => session === 'S2').map((row) => row.path);
  const first = H('cost', { POINT: 'cost:SIGSTOP' });
  await paused(first);
  const second = ok(await H('cost')).stdout;
  // What it has read is not what the other one has kept: the first figure stays.
  appendFileSync(path, `${JSON.stringify({ type: 'cost-state', totalCostUSD: 9 })}\n`);
  first.child.kill('SIGCONT');
  assert.equal(ok(await first).stdout, second);
  assert.match(second, /^S2 CHAT: used: \d+ min, 1\.00 \$\n$/);
  assert.deepEqual([(await costOf(project)).usd, await project.acts()], [1, ['S2 {"kept":true}', 'S2 {"kept":false}']]);
});

test('a conversation begun by /clear in the window is counted; one opened there by /resume is not, and no amount counts twice', async (t) => {
  const project = await setUp(t);
  const { H } = project;
  const talk = await project.talk();
  const other = await project.talk('S3', 'OTHER');
  await talk.spend({ usd: 1 });
  await talk.clear(true);
  await talk.spend({ usd: 0.5 });
  await other.spend({ usd: 4 });
  const last = (await project.rows('event')).filter(({ act, object }) => act === 'SessionStart' && object === 'S2').at(-1);
  assert.deepEqual(JSON.parse(last.detail), { source: 'clear', conversation: (await project.session()).harness_id });
  assert.equal(used(ok(await H('abandon', 'S2'))), '1.50 $');

  // S3 has begun one by `/clear` too, then goes on in both conversations of S2, spends there, and opens one of the human.
  await other.clear(true);
  await other.spend({ usd: 0.25 });
  for (const { harness_id: id } of (await project.rows('transcript')).filter(({ session }) => session === 'S2')) {
    await other.switchTo(id);
    await other.spend({ usd: 7 });
  }
  const mine = randomUUID();
  writeFileSync(join(project.state, 'fake', `${mine}.jsonl`), `${JSON.stringify({ type: 'user', message: { content: 'my own words' } })}\n`);
  await other.switchTo(mine);
  await other.spend({ usd: 8 });
  assert.equal(used(ok(await H('abandon', 'S3'))), 'at least 4.25 $ (2k tokens read, 200 written)');
  assert.equal((await costOf(project)).usd, 1.5);
});

test('a /clear that jorch has not recorded, as before this version, is not counted', async (t) => {
  const project = await setUp(t);
  const talk = await project.talk();
  await talk.spend({ usd: 1 });
  await talk.clear(true);
  await talk.spend({ usd: 0.5 });
  seed(project.registry(), (tx) => tx.run("UPDATE event SET detail = NULL WHERE act = 'SessionStart'"));
  assert.equal(used(ok(await project.H('abandon', 'S2'))), 'at least 1.00 $ (1k tokens read, 100 written)');
});

test('a run handed over is read by no handover, and has one line at its last closure', async (t) => {
  const project = await setUp(t);
  const { H, O, S } = project;
  await project.launch();
  await begun(project);
  await S.spend({ usd: 1 });
  ok(await S.jorch('handover', '--note', project.text('Go on.')));
  await S.endTurn();
  await begun(project);
  const N = project.harness('S3');
  ok(await N.jorch('takeover'));
  assert.deepEqual([(await project.session()).state, await costOf(project)], ['closed', null]);
  assert.equal(ok(await O.jorch('close', 'S2')).stdout, 'S2 is closed\n', 'its run goes on');
  assert.equal(ok(await H('cost')).stdout, 'no session is closed\n');
  await N.spend({ usd: 0.5 });
  assert.equal(used(ok(await H('abandon', 'S3'))), '1.50 $; no estimate');
  assert.match(ok(await H('cost')).stdout, /^S3 HELLO: used: \d+ min, 1\.50 \$; no estimate\n$/);
});

// A talk abandoned while its conversation was gone: what that closure said, and `back`, which puts it back with an amount.
async function unread(project, address, name) {
  await project.talk(address, name);
  const [path] = (await project.rows('transcript')).filter(({ session }) => session === address).map((row) => row.path);
  const bytes = readFileSync(path, 'utf8');
  rmSync(path);
  const closed = ok(await project.H('abandon', address));
  const back = (usd) => writeFileSync(path, `${bytes}${JSON.stringify({ type: 'cost-state', totalCostUSD: usd })}\n`);
  return { ...closed, back };
}

test('a conversation that is gone is unknown: jorch close on that session reads it again, jorch cost does not', async (t) => {
  const project = await setUp(t);
  const { H } = project;
  const S2 = await unread(project, 'S2', 'CHAT');
  assert.equal(used(S2), 'amount unknown');
  assert.equal(S2.stderr, '');
  const S3 = await unread(project, 'S3', 'OTHER');
  const once = ['S2 {"kept":true}', 'S3 {"kept":true}'];

  // Still gone: nothing is written.
  assert.equal(used(ok(await H('close', 'S2'))), 'amount unknown');
  assert.deepEqual([await costOf(project), await project.acts()], [{}, once]);
  S2.back(1);
  S3.back(2);
  assert.match(ok(await H('cost')).stdout, /^S3 .*amount unknown\nS2 .*amount unknown\n$/);
  assert.deepEqual([await costOf(project), await project.acts()], [{}, once]);
  assert.equal(used(ok(await H('close', 'S2'))), '1.00 $');
  assert.deepEqual([(await costOf(project)).usd, await costOf(project, 'S3')], [1, {}]);
  assert.deepEqual(await project.acts(), [...once, 'S2 {"kept":true}']);
  // A figure that is there is read no more.
  S2.back(9);
  assert.equal(used(ok(await H('close', 'S2'))), '1.00 $');
});

test('of two closures that read an unknown cost again, the first figure stays', async (t) => {
  const project = await setUp(t);
  const { H } = project;
  const S2 = await unread(project, 'S2', 'CHAT');
  S2.back(1);
  const first = H('close', 'S2', { POINT: 'cost:SIGSTOP' });
  await paused(first);
  assert.equal(used(ok(await H('close', 'S2'))), '1.00 $');
  S2.back(9);
  first.child.kill('SIGCONT');
  assert.equal(used(ok(await first)), '1.00 $');
  assert.deepEqual([(await costOf(project)).usd, await project.acts()],
    [1, ['S2 {"kept":true}', 'S2 {"kept":true}', 'S2 {"kept":false}']]);
});

test('a session abandoned before its harness has started is not read, and has no amount', async (t) => {
  const project = await setUp(t);
  project.fake.set({ hold: true });
  assert.equal((await project.H('talk', 'CHAT', { POINT: 'open:SIGKILL' })).signal, 'SIGKILL');
  assert.equal(used(ok(await project.H('abandon', 'S2'))), 'no conversation');
  assert.equal(ok(await project.H('cost')).stdout, 'no session is closed\n');
  assert.deepEqual([await costOf(project), await project.acts()], [null, []]);
});

// ---- Never in the way ----

// The adapters, with a reading that leaves a trace, then does what `how` says.
function reading(project, how = 'return fake.costOf(...args);', more = '') {
  const [file, trace] = [join(project.root, `reading-${randomUUID()}.mjs`), join(project.root, 'trace')];
  const fake = JSON.stringify(new URL('../helpers/fake-harness.mjs', import.meta.url).href);
  writeFileSync(file, `import { appendFileSync } from 'node:fs';
import * as fake from ${fake};
export * from ${fake};
export function costOf(...args) { appendFileSync(${JSON.stringify(trace)}, 'read\\n'); ${how} }
${more}
`);
  return { env: { JORCH_ADAPTERS: file }, count: () => (existsSync(trace) ? readFileSync(trace, 'utf8').split('\n').length - 1 : 0) };
}

test('nothing is read as long as systemd does not say whose processes are left', async (t) => {
  const project = await setUp(t);
  await (await project.talk()).spend({ usd: 1 });
  const { env, count } = reading(project, 'return fake.costOf(...args);', 'export const living = () => null;');
  assert.equal(used(ok(await project.H('abandon', 'S2', env))), 'amount not read yet');
  assert.deepEqual([count(), await costOf(project)], [0, null]);
  assert.equal(used({ stdout: `\n${ok(await project.H('cost')).stdout.replace('S2 CHAT: ', '')}` }), '1.00 $');
});

test('whatever the reading throws, the closure has ended before, with the same result and exit code, and the others are read', async (t) => {
  const project = await setUp(t);
  const { H } = project;
  await project.talk();
  await (await project.talk('S3')).spend({ usd: 1 });
  assert.equal((await H('abandon', 'S3', { POINT: 'cost:SIGKILL' })).signal, 'SIGKILL');
  const [S3] = (await project.rows('transcript')).filter(({ session }) => session === 'S3').map((row) => row.path);
  const broken = reading(project, `if (args[0][0].path !== ${JSON.stringify(S3)}) throw new Error('no such form'); return fake.costOf(...args);`);
  const { code, stdout, stderr } = await H('abandon', 'S2', broken.env);
  assert.equal(code, 0);
  assert.match(stdout, /^S2 is closed\. [^\n]+\nused: \d+ min, amount not read yet\n$/);
  assert.equal(stderr, 'warning: what S2 has cost cannot be read: no such form\n');
  assert.deepEqual([(await project.session()).state, await costOf(project), (await costOf(project, 'S3')).usd], ['closed', null, 1]);
  ok(await H('cost', broken.env));
});

test('a registry that refuses the write, or a figure that is no JSON, leaves the closure as it is, with a warning', async (t) => {
  const project = await setUp(t);
  const { H } = project;
  await (await project.talk()).spend({ usd: 1 });
  const closing = H('abandon', 'S2', { POINT: 'cost:SIGSTOP' });
  await paused(closing);
  const registry = project.registry();
  seed(registry, (tx) => tx.run("CREATE TRIGGER no_cost BEFORE UPDATE OF cost ON session BEGIN SELECT RAISE(ABORT, 'disk full'); END"));
  closing.child.kill('SIGCONT');
  const kept = ok(await closing);
  assert.match(kept.stdout, /^S2 is closed\. [^\n]+\nused: \d+ min, amount not read yet\n$/);
  assert.equal(kept.stderr, 'warning: what closed sessions have cost is not kept: disk full\n');
  seed(registry, (tx) => {
    tx.run('DROP TRIGGER no_cost');
    tx.run("UPDATE session SET cost = 'x' WHERE address = 'S2'");
  });
  const { stdout, stderr } = ok(await H('close', 'S2'));
  assert.match(stdout, /^S2 is closed\. [^\n]+\n$/);
  assert.match(stderr, /^warning: what S2 has used cannot be told: .*JSON.*\n$/);
});

test('status, wait, the hooks, a start, a resume, a handover and its transfer read no cost', async (t) => {
  const project = await setUp(t);
  const { H, repo } = project;
  await project.talk();
  assert.equal((await H('abandon', 'S2', { POINT: 'cost:SIGKILL' })).signal, 'SIGKILL');
  const { env, count } = reading(project);
  const as = async (address) => {
    const { attempt } = await project.session(address);
    return project.as({ ...env, JORCH_SESSION: address, JORCH_ATTEMPT: String(attempt) });
  };
  const human = (...args) => H(...args, env);
  ok(await human('status'));
  ok(await human('gate', 'list'));
  ok(await human('talk', 'NEXT'));
  await begun(project);
  await project.dies('S3');
  ok(await human('resume', 'S3'));
  ok(await human('start', repo, '--permission-mode', 'manual', '--replace'));
  await begun(project);
  ok(await (await as('S4'))('handover', '--note', project.text('Go on.')));
  await project.harness('S4').endTurn();
  await begun(project);
  const S5 = await as('S5');
  ok(await S5('takeover'));
  await project.harness('S5').endTurn();
  await S5('hook');
  await S5('wait', '--hook', '1');
  assert.equal(count(), 0);
  ok(await human('cost'));
  assert.equal(count(), 2, 'S2, and the orchestrator that was replaced');
});

// What a project goes through, as [code, output] for each command, and its acts. `costly`: every session has a cost at every moment.
async function played(t, costly) {
  const project = await setUp(t);
  const { H, O, S, repo, root } = project;
  if (costly) {
    const set = `BEGIN UPDATE session SET cost = '{"usd":9,"models":{"small":9},"whole":true}' WHERE address = NEW.address; END`;
    seed(project.registry(), (tx) => {
      tx.run(`CREATE TRIGGER costly_new AFTER INSERT ON session ${set}`);
      tx.run(`CREATE TRIGGER costly_again AFTER UPDATE OF cost ON session WHEN NEW.cost IS NULL ${set}`);
      tx.run('UPDATE session SET cost = NULL');
    });
  }
  const told = [];
  const plain = (text) => text.replaceAll(root, 'ROOT').replace(/\b[0-9a-f]{40}\b/g, 'SHA').replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'DATE')
    .replace(/\d+ min(utes)? ago/g, 'AGO').replace(/\bused: .*/g, 'used').replace(/\b[0-9a-f]{7,12}\b/g, 'SHORT');
  const does = async (command) => {
    const { code, stdout, stderr } = await command;
    // Not the notices, which follow a command when they are due.
    told.push([code, plain(stdout), plain(stderr).split('\n').filter((line) => /^(refused|warning)/.test(line))]);
  };
  await project.go();
  await does(O.jorch('launch', 'hello'));
  await begun(project);
  await does(H('status'));
  await project.dies('S2');
  await does(O.jorch('resume', 'S2'));
  await begun(project);
  await does(S.jorch('handover', '--note', project.text('Go on.')));
  await S.endTurn();
  await begun(project);
  const N = project.harness('S3');
  await does(N.jorch('takeover'));
  await does(O.jorch('close', 'S3'));
  await does(N.jorch('task', 'start'));
  const head = project.commit(WORK); // in the worktree that it has taken over
  await does(N.jorch('task', 'check'));
  project.review(head, 'S3');
  await does(project.integrate('S3'));
  await does(project.report({}, 'S3'));
  await N.endTurn();
  await does(O.jorch('close', 'S3'));
  await does(H('reopen', 'S3'));
  await begun(project);
  await does(H('status'));
  await does(H('abandon', 'S3'));
  await does(H('abandon', 'S3'));
  await does(H('talk', 'CHAT'));
  await begun(project);
  await does(H('start', repo, '--permission-mode', 'manual', '--replace'));
  await begun(project);
  await does(H('gate', 'list'));
  await does(H('status'));
  // Not those of the hooks either, which come when the harness gets to them.
  const others = ['cost', 'observed', 'SessionStart', 'UserPromptSubmit', 'Stop', 'listen', 'deliver'];
  const events = (await project.rows('event')).filter(({ act }) => !others.includes(act));
  return { told, acts: events.map(({ actor, act, object }) => plain(`${actor} ${act} ${object}`)) };
}

test('a project goes through the same acts, with the same answers, with and without a cost in the registry', async (t) => {
  const [without, costly] = await Promise.all([played(t, false), played(t, true)]);
  assert.deepEqual(without.told.map(([code]) => code), [0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0]);
  assert.deepEqual(costly, without);
});
