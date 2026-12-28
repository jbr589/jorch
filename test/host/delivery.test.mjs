// Delivery on the real Claude Code, tmux and systemd: npm run check:host, on a workstation only. An item is put in the registry
// and the harness, whose hooks arm `wait`, has to do the rest. Each case has a repository, a state folder and a tmux server of
// its own, so that they run at the same time. The model is small and its turns are few; their number is printed at the end.
import { makeRepo, seed } from '../helpers/repo.mjs';
import { answerTrust, assertPaid, hostSettings } from '../helpers/host.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import * as adapters from '../../src/adapters.mjs';
import { CHECK_DELAY, DELIVERY_DELAY } from '../../src/config.mjs';
import { isAlive } from '../../src/hold.mjs';
import { take } from '../../src/reserve.mjs';
import { evaluate } from '../../src/pending.mjs';
import { notify } from '../../src/registry.mjs';
import { sliceAtEnd } from '../helpers/slice.mjs';

const SHORT = 'Use no tool. Answer with the single word ok.';
// No command of the agent: nothing of it waits for a permission.
const NO_COMMAND = { permissions: { deny: ['Bash'] } };
// Whether the harness has given these words to the model: a message of the machine, which it writes when a turn begins on it, or
// during one. What the model does then is its own business, and no check waits for it: it may refuse what does not come from the
// human, or first ask to run the `jorch ack` that the text also asks for, and nothing of its answer is written while that waits.
const isGiven = (rows, words) => rows.some(({ type, origin, message, attachment }) =>
  (type === 'user' ? origin : attachment?.origin)?.kind === 'task-notification' && JSON.stringify(message ?? attachment).includes(words));
let calls = 0;
after(() => console.log(`model calls: ${calls}`));

// A registry where S1 is the orchestrator of a temporary repository, and the hands of the human on its window.
function setUp(t, settings = NO_COMMAND) {
  const { repo, state, jorch, ...made } = makeRepo(t);
  mkdirSync(join(repo, '.claude'));
  writeFileSync(join(repo, '.claude/settings.json'), hostSettings(settings));
  const registry = made.registry();
  sliceAtEnd(t, registry);
  seed(registry, (tx) => {
    tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", repo);
    const columns = 'address, name, repo, type, permission_mode';
    tx.run(`INSERT INTO session (${columns}) VALUES ('S1', 'MAIN', ?, 'orchestrator', 'manual')`, repo);
    tx.run("INSERT INTO lease (session) VALUES ('S1')");
  });
  const tmux = (...args) => spawnSync('tmux', ['-L', `jorch-${registry.id}`, ...args], { encoding: 'utf8' }).stdout;
  const screen = () => tmux('capture-pane', '-p');
  const row = () => registry.get("SELECT * FROM session WHERE address = 'S1'");
  const paths = () => registry.all('SELECT path FROM transcript').map(({ path }) => path).filter(existsSync);
  const rows = (path) => readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  const all = () => paths().flatMap(rows);
  const answers = () => all().filter((one) => one.type === 'assistant');
  // One per answer of the model, and one per summary that a compaction has asked of it.
  const summaries = () => all().filter((one) => one.isCompactSummary).length;
  const count = () => new Set(answers().map((one) => one.message.id)).size + summaries();
  const sent = [];
  const events = (act) => registry.all('SELECT * FROM event WHERE act = ? ORDER BY id', act);

  async function until(what, check) {
    for (const end = Date.now() + 90_000; Date.now() < end; await pause(200)) {
      if (await check()) return;
      await answerTrust(`jorch-${registry.id}`); // asked again at a resume, when another Claude Code has erased the answer
    }
    const last = registry.all('SELECT act, object, detail FROM event ORDER BY id DESC LIMIT 12');
    const items = registry.all('SELECT kind, handled, marks FROM notice');
    const told = paths().flatMap((path) => readFileSync(path, 'utf8').split('\n').slice(-6)).map((line) => line.slice(0, 300));
    const seen = JSON.stringify({ session: row(), items, events: last.reverse() }, null, 1);
    const shown = [['screen', screen()], ['registry', seen], ['transcript', told.join('\n')]];
    assert.fail(`never seen: ${what}\n${shown.map(([name, text]) => `--- ${name} ---\n${text}`).join('\n')}`);
  }

  const project = {
    ...{ repo, state, jorch, registry, tmux, screen, row, paths, rows, all, answers, sent, events, until },
    calls: count,
    // Starts the harness, or resumes the conversation that the session has.
    start(prompt = SHORT) {
      const session = seed(registry, (tx) => take(tx, 'session', 'S1', CHECK_DELAY));
      sent.push(adapters.fingerprint(prompt));
      adapters.open(registry, session, { cwd: repo, prompt });
    },
    atRest: (what = 'the end of the turn') => until(what, () => row().turn === 0 && answers().length > 0),
    armed: () => until('a wait armed by the harness', () => row().listener !== null && isAlive(row().listener)),
    // An item for the session, as a command of jorch would create it.
    item(word) {
      const what = `Test message ${word}: use no tool, answer with the single word ${word}.`;
      seed(registry, (tx) => void notify(tx, 'S1', 'sent-back', 'S1', what, `answer ${word}`));
      return what;
    },
    holds: (what) => paths().some((path) => readFileSync(path, 'utf8').includes(what)),
    receives: (words) => until(`"${words}" given to the session`, () => paths().some((path) => isGiven(rows(path), words))),
    async command(words) {
      tmux('send-keys', '-l', words);
      await pause(700); // typed too fast, the end of the line reads as part of a paste
      tmux('send-keys', 'Enter');
    },
    async end() {
      calls += count();
      await adapters.stop(registry, { address: 'S1', attempt: Infinity });
      tmux('kill-server');
    },
  };
  return project;
}

// A started session whose first turn is over and whose wait lives. `body` is run, and everything is stopped whatever happens.
async function onHost(t, body, settings) {
  const project = setUp(t, settings);
  try {
    project.start();
    await project.atRest('the end of the first turn');
    await project.armed();
    await body(project);
    assertPaid(project.paths());
  } finally {
    await project.end();
  }
}

describe('delivery on the real harness', { concurrency: true }, () => {
  test('armed from the start, silent without an item, woken at rest with its text, which is not the human', (t) =>
    onHost(t, async (project) => {
      const { row, answers, paths, sent, until, events } = project;
      assert.equal(events('listen').length >= 1, true);
      const before = project.calls();
      await pause(20_000);
      assert.deepEqual([project.calls(), row().turn], [before, 0], 'a turn started without an item');

      await project.receives(project.item('plum'));
      await project.atRest();
      assert.equal(events('deliver').length, 1);
      assert.equal(answers().length > 0, true);
      assert.equal(adapters.whoWrote(paths(), sent, []), 'machine-only', 'what a hook gave was taken for the human');
      assert.equal(adapters.humanSaid(paths(), sent, 'Test message plum'), null, 'what a hook gave was taken for the human');
      await until('a wait armed again', () => isAlive(row().listener));
    }));

  test('an item sent during a resume is received', async (t) => {
    await onHost(t, async (project) => {
      const { registry, row } = project;
      await adapters.stop(registry, row());
      project.start('Use no tool. Answer with the single word resumed.');
      await project.receives(project.item('quince'));
      assert.equal(row().attempt, 2);
    });
  });

  test('an item not closed is given again after a compaction, then in the conversation that a clear begins', (t) =>
    onHost(t, async (project) => {
      const { events, paths, until } = project;
      // The item has been given `times`, and the turn that received it last is over.
      const given = (times, when) => until(`the item given ${times} times${when}, and that turn over`, () =>
        events('deliver').length >= times && events('Stop').at(-1)?.id > events('deliver').at(-1).id);
      const text = project.item('medlar');
      await project.receives(text);
      await given(1, '');
      await project.armed();

      await project.command('/compact');
      await given(2, ', the last one after the compaction');
      await project.armed();
      const [former] = paths();

      await project.command('/clear');
      await until('the item again after the clear', () => events('deliver').length >= 3);
      await until('its text in the new conversation', () =>
        paths().some((path) => path !== former && readFileSync(path, 'utf8').includes(text)));
    }));

  test('a wait that is killed leaves the session out of reach: no turn for it, and a signal after the delay', (t) =>
    onHost(t, async (project) => {
      const { registry, row, until } = project;
      const signals = () => registry.all("SELECT recipient, object FROM notice WHERE kind = 'deaf'");
      const before = project.calls();
      await until('the deafness is seen', () => {
        const { listener } = row();
        if (listener && isAlive(listener)) process.kill(JSON.parse(listener).pid, 'SIGKILL');
        evaluate(registry);
        return row().deaf_since !== null;
      });
      assert.deepEqual(signals(), []);
      await pause(10_000);
      assert.deepEqual([project.calls(), row().turn], [before, 0], 'a turn started for a killed wait');
      const older = 'UPDATE session SET deaf_since = deaf_since - ?1, turn_at = turn_at - ?1';
      seed(registry, (tx) => void tx.run(older, DELIVERY_DELAY));
      evaluate(registry);
      assert.deepEqual(signals().map((one) => ({ ...one })), [{ recipient: 'H', object: 'S1' }]);
    }));

  // The only case with two harnesses: one asks nothing of the model to send, the other answers by the command that it is told.
  test('a request wakes an idle session, which answers it by the command, and the answer wakes who asked', async (t) => {
    const cli = fileURLToPath(new URL('../../src/cli.mjs', import.meta.url));
    const command = `${process.execPath} ${cli} answer 1 --file`;
    const project = setUp(t, { permissions: { allow: [`Bash(${command}:*)`, 'Bash(cat:*)'] } });
    const { repo, state, jorch, registry, row, until } = project;
    const other = () => registry.get("SELECT * FROM session WHERE address = 'S2'");
    const listens = (session) => session.turn === 0 && session.listener !== null && isAlive(session.listener);
    const [question, reply] = [join(state, 'question.txt'), join(repo, 'reply.txt')]; // in its folder: it may read it
    writeFileSync(question, 'Which fruit?');
    writeFileSync(reply, 'Use no tool. Answer with the single word sorb.');
    try {
      project.start('Use no tool, now or when a message reaches you. Answer now with the single word ok.');
      await until('the first session at rest and listening', () => listens(row()));
      const prompt = `Use no tool now: answer with the single word ok. Later you are handed request Q1. The file reply.txt
already holds its whole answer: do not open it. Run exactly this command with the Bash tool, in the foreground, and no other, then
answer ok: ${command} ${reply}`;
      // Made and reserved in one act: a session that nothing starts is a failed start, which MAIN is told of.
      const session = seed(registry, (tx) => {
        tx.run(`INSERT INTO session (address, name, repo, type, permission_mode) VALUES ('S2', 'CHAT', ?, 'talk', 'manual')`, repo);
        return take(tx, 'session', 'S2', CHECK_DELAY);
      });
      adapters.open(registry, session, { cwd: repo, prompt });
      await until('the second session at rest and listening', () => listens(other()));

      const env = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: String(row().attempt) };
      const sent = await jorch(['request', 'S2', 'question', '--file', question], { env });
      assert.equal(sent.code, 0, sent.stderr);
      const request = () => registry.get('SELECT state FROM request WHERE id = 1').state;
      await until('the request answered by its addressee', () => request() === 'answered');
      // In the conversation of who asked, and of no other.
      const mine = () => registry.all("SELECT path FROM transcript WHERE session = 'S1'").map(({ path }) => path)
        .filter(existsSync).flatMap(project.rows);
      await until('its sender woken by the answer', () => isGiven(mine(), 'Answer with the single word sorb.'));
      assertPaid(project.paths());
    } finally {
      await adapters.stop(registry, { address: 'S2', attempt: Infinity });
      await project.end();
    }
  });

  test('a wait that finds the registry locked goes on, and delivers once it is free', (t) =>
    onHost(t, async (project) => {
      const { registry, row, events, until } = project;
      const { listener } = row();
      const what = 'Use no tool. Answer with the single word sloe.';
      const db = new DatabaseSync(join(registry.dir, 'registry.db'), { timeout: 10_000 });
      const call = (method) => (sql, ...values) => db.prepare(sql)[method](...values);
      try {
        db.exec('BEGIN EXCLUSIVE');
        notify({ get: call('get'), run: call('run') }, 'S1', 'sent-back', 'S1', what, 'answer sloe');
        await pause(9000); // longer than a command waits for the registry
        assert.equal(isAlive(listener), true, 'the wait ended on a locked registry');
        db.exec('COMMIT');
      } finally {
        db.close();
      }
      await project.receives(what);
      await until('its delivery', () => events('deliver').length === 1);
    }));

  test('an item sent while a permission waits is queued, and the dialog is shown until it is approved', async (t) => {
    const project = setUp(t, {});
    const { repo, row, jorch, screen, until, events, tmux, all } = project;
    const status = async () => (await jorch(['status'])).stdout;
    const dialog = /^waits for you, S1: Bash waits for your answer since /m;
    try {
      const run = 'Run this shell command with the Bash tool, in the foreground: touch made';
      project.start(`${run}\nThen answer with the single word ok.`);
      await until('the permission dialog', () => row().dialog !== null);
      await pause(3000);
      project.item('damson');
      await until('the delivery of the item', () => events('deliver').length === 1);
      const [{ at }] = events('deliver');
      const queued = (one) => one.type === 'queue-operation' && Date.parse(one.timestamp) >= at;
      await until('its place in the queue', () => all().some(queued));
      await pause(3000);
      assert.equal(existsSync(join(repo, 'made')), false, `the command ran without an approval\n${screen()}`);
      const shown = await status();
      assert.match(shown, dialog, `the dialog is no longer shown once an input is queued\n${shown}\n${screen()}`);

      tmux('send-keys', 'Enter'); // the first choice, which is yes
      await until('the approved command', () => existsSync(join(repo, 'made')));
      await until('no dialog in the status', async () => !dialog.test(await status()));
      assertPaid(project.paths());
    } finally {
      await project.end();
    }
  });
});
