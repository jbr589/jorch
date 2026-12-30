// The next act of a session that a yes given ahead leaves out: each cell of the table of the plan close-alone, in each place where it
// can occur, with two obstacles at once in the order of each column, and the act then run. S1 is the orchestrator, S2 the session.
import { WORK, ok, refused, startProject, until } from '../helpers/e2e.mjs';
import { cleanEnv } from '../../src/config.mjs';
import { seed } from '../helpers/repo.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const AHEAD = 'Close them (Recommended)';
const ALL = 'jorch gate ask closure --all --announce, then say it, whatever runs';
const OWN = 'nothing: S2 asks its own closure gate';
const BACK = 'jorch ack S2 --send-back <reason>';
const HUMAN = 'say it to the human; when they want it closed, jorch close S2: refused on purpose, it has S2 ask its own closure gate';
const READ = `read its anomalies, then jorch ack S2, or ${BACK}`;
const later = (seconds) => `later, in the background: sleep ${seconds} && jorch close S2`;

// A session up to its first report, its turn over. `column`: a live run, a run that was reopened, or a talk. `written`: the human
// has written in a live run before its report, so it does not close on criteria. `ahead: false`: no yes is given ahead.
async function setUp(t, column, { written = false, ahead = true } = {}) {
  const project = await startProject(t);
  const { H, O, S, harness } = project;
  const state = { project, column, live: column === 'live', talk: column === 'talk', criteria: column === 'live' && !written };
  let filed = 0;
  state.move = (sql, ...values) => seed(project.registry(), (tx) => void tx.run(sql, ...values));
  // The report again, or the first one: a new text makes it a new one.
  state.file = async () => {
    const changes = { Frictions: `friction ${++filed}` };
    if (state.live) return ok(await project.report(changes));
    const fields = {
      ...{ Verdict: 'done', Integration: 'n/a', SHA: 'n/a', 'Open points': 'none', Detail: 'what was done', Review: 'n/a' },
      ...{ Tests: 'n/a', ...changes },
    };
    const file = project.out('report.md');
    writeFileSync(file, Object.entries(fields).map(([label, text]) => `${label}: ${text}\n`).join(''));
    return ok(await S.jorch('report', file));
  };
  const turn = () => until('the turn of S2', async () => (await project.session('S2')).turn === 1);
  if (column === 'talk') {
    ok(await H('talk', 'CHAT'));
    await turn();
  } else {
    await project.launch();
    if (written) {
      await S.type('Keep the old parser.');
      await S.endTurn();
    }
    await project.ready(WORK);
    ok(await project.integrate());
    if (column === 'reopened') {
      ok(await project.report()); // still a live run
      await S.endTurn();
      ok(await O.jorch('close', 'S2'));
      ok(await H('reopen', 'S2'));
      await turn();
    }
  }
  if (ahead) await project.gate(O, AHEAD, 'closure', '--ahead');
  await state.file();
  await S.endTurn();
  state.yes = (await project.rows('gate')).find((row) => row.type === 'closure' && row.target === 'S0')?.id;
  state.notices = async (kind) => (await project.rows('notice')).filter((row) => row.kind === kind && row.object === 'S2');
  state.lastReport = async () => (await state.notices('report')).at(-1).text.split('\nNext: ')[1].split('\n')[0];
  state.ack = async () => ok(await O.jorch('ack', 'S2')).stdout.trim().split('\nNext: ')[1];
  state.line = async () => /^S2 [^]*?\n {2}closure: (.*)$/m.exec(ok(await H('status')).stdout)[1];
  state.asked = async () => (await state.notices('closure-needed')).filter((row) => !row.handled).length;
  state.own = harness('S2');
  return state;
}

// What ends the choice that the gate obstacle leaves open.
const COLOUR = 'it is a choice that S2 has worded: an option picked in its window ends it, or words of the human there, which S2 '
  + 'records with `jorch decide --about S2 --subject colour --words "<their words>"`';

// The obstacles. `before`: in place when the report is filed, so the notice tells of it. `after`: it comes once that is done. `why`,
// `act`, `code`: what each place then says, by the column. `end` takes it away.
const OBSTACLES = {
  anomaly: {
    // A gate answered without proof of who gave the answer is an anomaly of the next report.
    async before(s) {
      s.move(`INSERT INTO gate (session, type, repo, target, subject, question, options, asks, state)
        VALUES ('S2', 'arbitration', (SELECT repo FROM session WHERE address = 'S2'), 'S2', 'proof', '', '[]', 1, 'lapsed')`);
      s.move(`INSERT INTO notice (recipient, kind, object, text, handled)
        VALUES ('H', 'gate-unproven', (SELECT 'G' || max(id) FROM gate), 'unproven', 1)`);
      s.proof = (await s.project.rows('gate')).at(-1).id;
    },
    code: () => 'not-acknowledged', act: () => READ,
    why: (s) => `an anomaly of its report is not acknowledged (ANOMALY: answers without proof: G${s.proof})`,
  },
  gate: {
    async before(s) {
      s.move(`INSERT INTO gate (session, type, repo, target, subject, question, options, asks, state)
        VALUES ('S2', 'arbitration', (SELECT repo FROM session WHERE address = 'S2'), 'S2', 'colour', 'Which?', '[]', 1, 'asked')`);
      s.gate = (await s.project.rows('gate')).at(-1).id;
    },
    code: () => 'gate-open', act: () => later(600), why: (s) => `G${s.gate} waits for the human in S2: ${COLOUR}`,
    end: (s) => s.move("UPDATE gate SET state = 'lapsed' WHERE id = ?", s.gate),
  },
  wrote: {
    async after(s) {
      s.criteria = false;
      await s.own.type('Not so fast.');
      await s.own.endTurn();
    },
    code: () => 'closure-needed', act: (s) => (s.talk ? HUMAN : OWN), why: () => 'wrote in S2 since its report: human',
  },
  // Nobody can tell: the only way for the notice to say it.
  unknown: {
    async before(s) {
      const files = (await s.project.rows('transcript')).filter((row) => row.session === 'S2');
      assert.ok(files.length);
      for (const { path } of files) rmSync(path, { force: true });
      s.criteria = false;
    },
    code: () => 'closure-needed', act: (s) => (s.talk ? HUMAN : OWN), why: () => 'wrote in S2 since its report: unknown',
  },
  // Kept since the current report.
  kept: {
    async after(s) {
      const { O } = s.project;
      s.criteria = false;
      await O.type('Leave S2 open.');
      ok(await O.jorch('gate', 'keep', 'S2', '--words', 'Leave S2 open.'));
      await O.endTurn();
      s.kept = (await s.project.rows('gate')).at(-1).id;
    },
    code: () => 'closure-needed',
    act: (s) => (s.talk ? 'nothing; on their words, jorch gate ask closure --session S2 --announce' : OWN),
    why: (s) => (s.talk ? `the human keeps S2 open (G${s.kept})` : `the human keeps it open (G${s.kept})`),
  },
  // Kept, then reported again.
  keptBefore: {
    async before(s) {
      await OBSTACLES.kept.after(s);
    },
    code: () => 'closure-needed', act: (s) => (s.talk ? ALL : OWN),
    why: (s) => (s.talk ? `the last answer about it, G${s.kept}, is no yes` : OBSTACLES.kept.why(s)),
  },
  trunk: {
    // Of a live run, a report refuses files that are not committed: the commits of a submodule are what only a closure looks for.
    before(s) {
      if (!s.live) return s.project.write({ 'notes.md': 'half\n' });
      s.sub = join(s.project.repo, '.git/worktrees/S2/modules/lib');
      const git = (...args) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test', ...args],
        { env: cleanEnv(), encoding: 'utf8', input: '' }).trim();
      git('init', '-q', '--bare', s.sub);
      s.made = git('-C', s.sub, 'commit-tree', git('-C', s.sub, 'mktree'), '-m', 'kept nowhere else');
      git('-C', s.sub, 'update-ref', 'refs/heads/main', s.made);
    },
    code: (s) => (s.live ? 'in-flight' : 'closure-needed'), act: (s) => (s.live ? BACK : s.talk ? ALL : OWN),
    why: (s) => (s.live ? `commits of S2 missing from dev, or on no remote: ${s.made} in ${s.sub}`
      : `files not committed in ${s.project.path()}: notes.md`),
  },
  waits: {
    after(s) {
      s.move(`INSERT INTO request (type, sender, addressee, text, repo, deadline)
        VALUES ('question', 'S1', 'S2', 'Why?', (SELECT repo FROM session WHERE address = 'S2'), ?)`, Date.now() + 3_600_000);
    },
    code: () => 'pending', act: (s) => (s.criteria ? BACK : later(60)),
    why: () => 'Q1 waits for your answer: jorch answer 1 --file <text>',
    end: (s) => s.move("UPDATE request SET state = 'withdrawn'"),
  },
  asks: {
    after(s) {
      s.move(`INSERT INTO request (type, sender, addressee, text, repo, deadline)
        VALUES ('question', 'S2', 'S1', 'Why?', (SELECT repo FROM session WHERE address = 'S2'), ?)`, Date.now() + 3_600_000);
    },
    code: () => 'pending', act: () => later(60), why: () => 'your question Q1 is open: wait for its answer, or jorch request --withdraw 1',
    end: (s) => s.move("UPDATE request SET state = 'withdrawn'"),
  },
};

// The whole of what a place says of the obstacle: the act, then the reason. Of a run on criteria, nothing is said to be left out.
const words = (s, one) => `${one.act(s)}${s.criteria ? ': ' : `. G${s.yes}, the yes given ahead, leaves it out: `}${one.why(s)}`;
const free = (s) => (s.live ? 'jorch close S2' : `jorch close S2, on G${s.yes}, the yes given ahead`);
const askedByRun = (s, one) => !s.talk && one.act(s) === OWN;

// Puts the obstacles in place, then looks at each place. The first one of the list is the one that each place gives.
async function look(t, column, names, options) {
  const s = await setUp(t, column, options);
  const all = names.map((name) => OBSTACLES[name]);
  const one = all[0];
  for (const obstacle of all) await obstacle.before?.(s);
  const early = all.filter((obstacle) => obstacle.before);
  if (early.length) {
    await s.file();
    await s.own.endTurn();
  }
  // The notice tells of the first obstacle in place at the filing: for an anomaly, after what comes first.
  const inNotice = all.filter((obstacle) => obstacle.before);
  const rest = inNotice.filter((obstacle) => obstacle !== OBSTACLES.anomaly);
  const filed = rest.length ? words(s, rest[0]) : free(s);
  const unread = inNotice.includes(OBSTACLES.anomaly);
  const expected = unread
    ? `read it, then jorch ack S2, or jorch ack S2 --send-back <reason or answer>. Once acknowledged: ${filed}` : filed;
  assert.equal(await s.lastReport(), expected);
  assert.equal(await s.asked(), !unread && rest.length && askedByRun(s, rest[0]) ? 1 : 0, 'told at the filing');
  for (const obstacle of all) await obstacle.after?.(s);

  const refusedAs = async (obstacle) => {
    const result = await s.project.O.jorch('close', 'S2');
    refused(result, obstacle.code(s));
    const [first] = result.stderr.split('\n');
    const whole = `refused: ${obstacle.code(s)}: ${words(s, obstacle)}`;
    const after = obstacle.code(s) === 'closure-needed' && (!s.talk || obstacle.act(s) === HUMAN) ? '. After a yes: ' : '';
    assert.equal(first.slice(0, whole.length + after.length), `${whole}${after}`);
    if (!after) assert.equal(first, whole);
    assert.equal(await s.line(), first, 'the closure line of jorch status');
  };
  const listed = async (obstacle) => {
    if (!s.talk) return;
    const result = await s.project.O.jorch('gate', 'ask', 'closure', '--all');
    // These two are not left out: the question asks about them.
    if (obstacle.act(s) === ALL) {
      ok(result);
      return assert.match(JSON.parse(result.stdout).questions[0].question, /\nS2 CHAT, talk/);
    }
    refused(result, 'nothing-to-close');
    assert.equal(result.stderr.split('\n')[0], `refused: nothing-to-close: no session can be closed. S2 is left out: ${words(s, obstacle)}`);
  };
  await refusedAs(one);
  await listed(one);
  // The last line of an acknowledgement: what comes once the anomaly is read.
  const then = all.find((obstacle) => obstacle !== OBSTACLES.anomaly);
  assert.equal(await s.ack(), then ? words(s, then) : free(s));
  if (then) {
    await refusedAs(then);
    assert.equal(await s.asked(), askedByRun(s, then) || then.act(s) === HUMAN ? 1 : 0, 'told once, and only then');
  }
  return { s, then };
}

// Runs what the act says, which is not refused, but the one on purpose.
async function run(s, obstacle) {
  const { O } = s.project;
  const act = obstacle.act(s);
  const closes = async () => ok(await O.jorch('close', 'S2'));
  if (act === OWN) return ok(await s.own.jorch('gate', 'ask', 'closure'));
  if (act === BACK) return ok(await O.jorch('ack', 'S2', '--send-back', 'finish it'));
  if (act === ALL) return ok(await O.jorch('gate', 'ask', 'closure', '--all', '--announce'));
  if (act === HUMAN) {
    refused(await O.jorch('close', 'S2'), 'closure-needed');
    return ok(await s.own.jorch('gate', 'ask', 'closure'));
  }
  if (act.startsWith('nothing; ')) return ok(await O.jorch('gate', 'ask', 'closure', '--session', 'S2', '--announce'));
  if (act.startsWith('later')) {
    obstacle.end(s);
    return closes();
  }
  assert.fail(`no command for: ${act}`);
}

// ---- One obstacle ----

// Each row of the table, in each column. A live run is written in before its report when the row says that it is not on criteria.
const ROWS = {
  live: [['anomaly'], ['gate'], ['gate', { written: true }], ['wrote', { written: true }], ['unknown', { written: true }],
    ['kept'], ['keptBefore'], ['trunk'], ['trunk', { written: true }], ['waits'], ['waits', { written: true }],
    ['asks', { written: true }]],
  reopened: [['anomaly'], ['gate'], ['wrote'], ['unknown'], ['kept'], ['keptBefore'], ['trunk'], ['waits'], ['asks']],
  talk: [['anomaly'], ['gate'], ['wrote'], ['unknown'], ['kept'], ['keptBefore'], ['trunk'], ['waits'], ['asks']],
};
for (const [column, rows] of Object.entries(ROWS)) {
  for (const [name, options] of rows) {
    const told = options?.written ? ', written in before' : '';
    test(`${column}${told}, ${name}: each place gives the reason and its act, which is then not refused`, async (t) => {
      const { s, then } = await look(t, column, [name], options);
      if (then) return run(s, then);
      ok(await s.project.O.jorch('close', 'S2')); // the anomaly is read: none of these
    });
  }
}

// ---- Two at once ----

// The first of each pair comes first: in a live run, work off the trunk comes just after the question of its own.
const PAIRS = {
  live: [['anomaly', 'gate'], ['gate', 'trunk'], ['trunk', 'unknown'], ['trunk', 'kept'], ['wrote', 'kept'], ['kept', 'waits']],
  reopened: [['anomaly', 'gate'], ['gate', 'wrote'], ['wrote', 'kept'], ['kept', 'trunk'], ['trunk', 'waits']],
  talk: [['anomaly', 'gate'], ['gate', 'wrote'], ['wrote', 'kept'], ['kept', 'trunk'], ['trunk', 'waits']],
};
for (const [column, pairs] of Object.entries(PAIRS)) {
  for (const names of pairs) {
    test(`${column}, ${names.join(' and ')}: the first one gives the act`, async (t) => {
      // Written in before its report, so that the run is not on criteria, but for the pairs of what criteria look at.
      const written = column === 'live' && !['anomaly', 'gate'].includes(names[0]);
      await look(t, column, names, { written });
    });
  }
}

test('a run on criteria with its own question to a session open is not left out: it closes', async (t) => {
  const s = await setUp(t, 'live');
  OBSTACLES.asks.after(s);
  assert.equal(await s.ack(), 'jorch close S2');
  assert.equal(await s.line(), 'jorch close S2');
  ok(await s.project.O.jorch('close', 'S2'));
});

test('a reopened run whose work is off the trunk after its report is told to ask at jorch ack, once', async (t) => {
  const s = await setUp(t, 'reopened');
  s.project.write({ 'notes.md': 'half\n' });
  assert.equal(await s.asked(), 0);
  await s.ack();
  await s.ack();
  assert.equal(await s.asked(), 1);
});

test('without any yes ahead, a kept live run with work off the trunk is sent back first', async (t) => {
  const s = await setUp(t, 'live', { ahead: false });
  OBSTACLES.trunk.before(s);
  await OBSTACLES.kept.after(s);
  assert.equal(await s.ack(), `${BACK}: ${OBSTACLES.trunk.why(s)}`);
  refused(await s.project.O.jorch('close', 'S2'), 'in-flight', /: jorch ack S2 --send-back <reason>: /);
  assert.equal(await s.asked(), 0);
});

test('a yes ahead that has ended gives no act', async (t) => {
  const s = await setUp(t, 'talk');
  s.move("UPDATE gate SET subject = ? WHERE id = ?", new Date(Date.now() - 1000).toISOString(), s.yes);
  assert.equal(await s.ack(), undefined);
  assert.match(await s.line(), /^refused: closure-needed: S2 waits for the yes of the human: /);
});

test('under a yes ahead, a turn and a background hold a closure back as before, and a question to the human comes first', async (t) => {
  const s = await setUp(t, 'live');
  const { O } = s.project;
  s.move("UPDATE session SET turn = 1 WHERE address = 'S2'");
  refused(await O.jorch('close', 'S2'), 'turn-running', /S2 has not ended its turn/);
  await OBSTACLES.gate.before(s);
  refused(await O.jorch('close', 'S2'), 'gate-open', /: later, in the background: sleep 600 && jorch close S2: G\d+ waits/);
  OBSTACLES.gate.end(s);
  s.move(`UPDATE session SET turn = 0, background = '[{"id":"b1"}]' WHERE address = 'S2'`);
  refused(await O.jorch('close', 'S2'), 'in-flight', /: jorch ack S2 --send-back <reason>: background of S2: /);
});

test('under a yes ahead, a yes of theirs that their words hold back is what the refusal says', async (t) => {
  const s = await setUp(t, 'talk');
  const { O, S } = s.project;
  await O.type('Close S2.');
  ok(await O.jorch('gate', 'yes', 'S2', '--words', 'Close S2.'));
  await O.endTurn();
  const asked = JSON.parse(ok(await O.jorch('gate', 'ask', 'closure', '--session', 'S2,')).stdout);
  await O.answer(asked, 'Not before I have read it.');
  await O.endTurn();
  await S.endTurn();
  refused(await O.jorch('close', 'S2'), 'closure-needed', /: the yes of G\d+ is held back: the human has answered G\d+ in words since\./);
  assert.equal(await s.asked(), 0);
});

// ---- Their yes to its own question ----

// S2 asks its own closure gate, the human says yes there, and their turn ends.
async function agree(s) {
  const asked = JSON.parse(ok(await s.own.jorch('gate', 'ask', 'closure')).stdout);
  await s.own.answer(asked, asked.questions[0].options[0].label);
  await s.own.endTurn();
}

// An acknowledgement then gives the one command, tells the run nothing, and the command is not refused.
async function closesOnTheirs(s) {
  assert.equal(await s.asked(), 0);
  assert.equal(await s.ack(), 'jorch close S2');
  assert.equal(await s.asked(), 0, 'told nothing');
  assert.equal(await s.line(), 'jorch close S2');
  ok(await s.project.O.jorch('close', 'S2'));
}

for (const [column, options] of [['live', { written: true }], ['reopened'], ['talk']]) {
  test(`${column}: their yes to its own question, under a yes ahead, is what jorch ack gives`, async (t) => {
    const s = await setUp(t, column, options);
    await OBSTACLES.wrote.after(s);
    await agree(s);
    await closesOnTheirs(s);
  });
}

test('a reopened run with work off the trunk, and their yes to its own question, is closed on it', async (t) => {
  const s = await setUp(t, 'reopened');
  OBSTACLES.trunk.before(s);
  await agree(s);
  await closesOnTheirs(s);
});

test('a live run with work off the trunk is sent back, whatever their yes and its open question', async (t) => {
  const s = await setUp(t, 'live', { written: true });
  await OBSTACLES.wrote.after(s);
  await agree(s);
  OBSTACLES.trunk.before(s);
  await OBSTACLES.gate.before(s);
  assert.equal(await s.ack(), `${BACK}. G${s.yes}, the yes given ahead, leaves it out: ${OBSTACLES.trunk.why(s)}`);
  refused(await s.project.O.jorch('close', 'S2'), 'in-flight', /: jorch ack S2 --send-back <reason>: /);
  assert.equal(await s.asked(), 0);
  ok(await s.project.O.jorch('ack', 'S2', '--send-back', 'finish it'));
});

test('their yes to its own question, followed by their words, no longer stands: the run is told to ask again', async (t) => {
  const s = await setUp(t, 'live', { written: true });
  await OBSTACLES.wrote.after(s);
  await agree(s);
  await OBSTACLES.wrote.after(s);
  assert.equal(await s.ack(), words(s, OBSTACLES.wrote));
  assert.equal(await s.asked(), 1);
});

// As the sheet says: the keep tells nothing, one `jorch close` after it does.
for (const column of ['live', 'reopened']) {
  test(`${column}: a run kept after its report is told by the refusal of one jorch close, not by the keep`, async (t) => {
    const s = await setUp(t, column, { ahead: false });
    await OBSTACLES.kept.after(s);
    assert.equal(await s.asked(), 0);
    refused(await s.project.O.jorch('close', 'S2'), 'closure-needed', /: nothing: S2 asks its own closure gate/);
    assert.equal(await s.asked(), 1);
    ok(await s.own.jorch('gate', 'ask', 'closure'));
  });
}

// ---- What tells the orchestrator ----

const CHOICE = { about: 'S2', subject: 'colour', question: 'Which colour?',
  options: [{ label: 'One', description: 'The first.' }, { label: 'Two', description: 'The second.' }] };

for (const ending of ['answered', 'ended by words']) {
  for (const name of ['wrote', 'kept']) {
    test(`a live run whose question is ${ending}, then ${name}: the orchestrator is led to its own gate`, async (t) => {
      const project = await startProject(t);
      const { O, S } = project;
      await project.gate(O, AHEAD, 'closure', '--ahead');
      await project.launch();
      await project.ready(WORK);
      ok(await project.integrate());
      const asked = JSON.parse(ok(await S.jorch('gate', 'ask', 'arbitration', '--file', project.text(JSON.stringify(CHOICE)))).stdout);
      ok(await project.report());
      if (name === 'kept') {
        await O.type('Leave S2 open.');
        ok(await O.jorch('gate', 'keep', 'S2', '--words', 'Leave S2 open.'));
        await O.endTurn();
      }
      if (ending === 'answered') await S.answer(asked, 'Two');
      await S.endTurn();
      if (name === 'wrote') {
        await S.type('Not so fast, keep port 80.');
        await S.endTurn();
      }
      ok(await project.H('gate', 'list'));
      const decided = async () => (await project.rows('notice')).filter((row) => row.kind === 'gate-decided').at(-1);
      if (ending === 'answered') assert.match((await decided()).text, /\nNext: jorch close S2$/);
      else {
        // Nobody tells the orchestrator: its next try finds the question still open, then ended by their words.
        refused(await O.jorch('close', 'S2'), 'gate-open', /: later, in the background: sleep 600 && jorch close S2/);
        await S.type('Keep the choice as it is.');
        ok(await S.jorch('decide', '--about', 'S2', '--subject', 'colour', '--words', 'Keep the choice as it is.'));
        await S.endTurn();
      }
      // The command passes or not: refused, it gives the next act and tells the run.
      refused(await O.jorch('close', 'S2'), 'closure-needed', /: nothing: S2 asks its own closure gate\. G1, the yes given ahead/);
      const told = (await project.rows('notice')).filter((row) => row.kind === 'closure-needed' && !row.handled);
      assert.equal(told.length, 1);
      ok(await S.jorch('gate', 'ask', 'closure'));
    });
  }
}

test('the text of a yes given ahead says to do what jorch status says, and a jorch close once tells a run', async (t) => {
  const s = await setUp(t, 'live', { written: true, ahead: false });
  const { O, H } = s.project;
  await OBSTACLES.wrote.after(s);
  await O.type('yes, close them from now on');
  const written = ok(await O.jorch('gate', 'yes', 'closure', '--ahead', '--words', 'yes, close them from now on')).stdout;
  assert.match(written, /\nNext: nothing to wait for: do what the closure line of jorch status says of each session that has reported, a later included, then what the reports say\. For a run whose line says that it asks its own closure gate, run its jorch close once: the refusal tells it\n?$/);
  assert.match(ok(await H('status')).stdout, /closure: refused: closure-needed: nothing: S2 asks its own closure gate\. G\d+,/);
  assert.equal(await s.asked(), 0, 'jorch status only shows');
  refused(await O.jorch('close', 'S2'), 'closure-needed');
  assert.equal(await s.asked(), 1);
  // The run is told why, not what the orchestrator does.
  assert.match((await s.notices('closure-needed')).at(-1).text, /^wrote in S2 since its report: human\nNext: jorch gate ask closure, /);
  // The command of the human is refused as before, with what leaves the run out of the yes.
  refused(await H('close', 'S2'), 'closure-needed', /: wrote: human\. Only its closure gate closes it\. After a yes: .*\. G\d+, the yes given ahead, leaves it out: wrote in S2 since its report: human$/m);
});
