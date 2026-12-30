// One yes given ahead closes each finished session alone: talks, framings and runs, reopened or not, when all their work is on the
// trunk and nothing waits for them. What it leaves out is told why. Only `jorch` commands and the orders of the harness. S1 is the
// orchestrator.
import { NOTHING, WORK, ok, planText, refused, startProject, until } from '../helpers/e2e.mjs';
import { cleanEnv } from '../../src/config.mjs';
import { seed } from '../helpers/repo.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const AHEAD = 'Close them (Recommended)';
const OWN_CLOSE = 'Close it (Recommended)';
const OWN_KEEP = 'Keep it open';
const asks = (address = 'S2') => `nothing: ${address} asks its own closure gate`;
const COVERS = /^G1, the yes given ahead, covers S2: ask nothing, end your turn$/m;

async function setUp(t, files) {
  const project = await startProject(t, files);
  const { H, O, S, harness } = project;
  const makes = {
    ahead: () => project.gate(O, AHEAD, 'closure', '--ahead'),
    // The human says it to the orchestrator, which records it.
    async keep(address = 'S2') {
      await O.type(`Leave ${address} open.`);
      ok(await O.jorch('gate', 'keep', address, '--words', `Leave ${address} open.`));
      await O.endTurn();
    },
    async says(address, words) {
      await harness(address).type(words);
      await harness(address).endTurn();
    },
    // A run up to its report; `changes`: of the report. Returns what `jorch report` prints.
    async reports(changes = {}, address = 'S2') {
      await project.ready({ ...WORK, [`src/${address}.mjs`]: '' }, address);
      ok(await project.integrate(address));
      return ok(await project.report(changes, address)).stdout;
    },
    async finishes(changes, address = 'S2') {
      const printed = await makes.reports(changes, address);
      await harness(address).endTurn();
      return printed;
    },
    // The report of a session without a run, or of a run that was reopened.
    async own(address = 'S2', changes = {}) {
      const fields = {
        ...{ Verdict: 'done', Integration: 'n/a', SHA: 'n/a', 'Open points': 'none', Detail: 'what was done', Frictions: 'none' },
        ...{ Review: 'n/a', Tests: 'n/a', ...changes },
      };
      const file = project.out('report.md', address);
      writeFileSync(file, Object.entries(fields).map(([label, text]) => `${label}: ${text}\n`).join(''));
      return ok(await harness(address).jorch('report', file)).stdout;
    },
    async talk(name = 'CHAT', address = 'S2') {
      ok(await H('talk', name));
      await until(`the turn of ${address}`, async () => (await project.session(address)).turn === 1);
    },
    async reopened() {
      await project.launch();
      await project.finish();
      ok(await O.jorch('close', 'S2'));
      ok(await H('reopen', 'S2'));
      await until('the turn of S2', async () => (await project.session('S2')).turn === 1);
    },
    close: (address = 'S2') => O.jorch('close', address),
    notices: async (kind, object = 'S2') =>
      (await project.rows('notice')).filter((row) => row.kind === kind && row.object === object),
    last: async (kind, object) => (await makes.notices(kind, object)).at(-1)?.text,
    closures: async () => (await project.rows('gate')).filter((row) => row.type === 'closure' && row.target !== 'S0'),
    stateOf: async (address = 'S2') => (await project.session(address)).state,
    async line(address = 'S2') {
      return new RegExp(`^${address} [^]*?\\n  closure: (.*)$`, 'm').exec(ok(await H('status')).stdout)?.[1];
    },
    // The only write that no command makes.
    move: (sql, ...values) => seed(project.registry(), (tx) => void tx.run(sql, ...values)),
    // A question that waits for `addressee`, as one sent before its report would: none can be sent to it any more.
    question: (sender, addressee) => makes.move(`INSERT INTO request (type, sender, addressee, text, repo, deadline)
      VALUES ('question', ?, ?, 'Why?', (SELECT repo FROM session WHERE address = 'S2'), ?)`, sender, addressee, Date.now() + 3_600_000),
  };
  return { ...project, ...makes };
}

// ---- Covered ----

test('a run in which the human has written closes on the yes given ahead, with no question, and its open points are printed',
  async (t) => {
    const project = await setUp(t);
    const { H, S, ahead, says, reports, close, notices, closures, left } = project;
    await ahead();
    await project.launch();
    await says('S2', 'Keep the old parser.');
    const printed = await reports({ 'Open points': 'the docs', Detail: '\n- D1: test/hello.test.mjs\n- Deviations: one file more' });
    assert.match(printed, COVERS);
    // In its window, while its turn runs: it asks nothing.
    refused(await S.jorch('gate', 'ask', 'closure'), 'nothing-to-ask', /: G1, the yes given ahead, covers S2: ask nothing, end your turn$/m);
    assert.equal((await notices('report'))[0].text.split('\nNext: ')[1], 'jorch close S2');
    await S.endTurn();
    assert.equal(await project.line(), 'jorch close S2');
    const closed = ok(await close()).stdout;
    assert.match(closed, /^S2 is closed\ndeviations: one file more\nopen points: the docs\n/);
    assert.deepEqual(await closures(), []);
    assert.deepEqual(await notices('closure-needed'), []);
    const event = (await project.rows('event')).find((row) => row.act === 'close' && row.object === 'S2');
    assert.deepEqual(JSON.parse(event.detail), { ahead: 1 });
    assert.deepEqual(left(), NOTHING);
    assert.match(ok(await H('status')).stdout, /^yes given ahead G1: each finished talk, framing and run whose work is all on the trunk, and each former orchestrator, may be closed without a question, until you take it back: /m);
  });

test('a yes given after the report covers the run, and without it the run is asked about as before', async (t) => {
  const project = await setUp(t);
  const { O, ahead, says, finishes, close, notices, closureLine } = project;
  await project.launch();
  await says('S2', 'Keep the old parser.');
  assert.doesNotMatch(await finishes(), /covers/);
  assert.equal((await project.rows('notice')).filter((row) => row.kind === 'closure-needed').length, 0);
  refused(await close(), 'closure-needed', /: wrote: human\. Only its closure gate closes it\./);
  assert.doesNotMatch((await notices('closure-needed'))[0].text, /yes given ahead/);
  await ahead();
  ok(await close());
});

test('a session covered by the yes asks nothing: a talk too, in its window, before its turn ends and before any acknowledgement',
  async (t) => {
    const project = await setUp(t);
    const { ahead, talk, own, harness } = project;
    await ahead();
    await talk();
    assert.match(await own(), COVERS);
    refused(await harness('S2').jorch('gate', 'ask', 'closure'), 'nothing-to-ask', /G1/);
    // An anomaly, not read yet, and a command in the background change nothing of what it is told.
    project.move("UPDATE report SET acknowledged = 0 WHERE session = 'S2'");
    project.move(`UPDATE session SET background = '[{"id":"b1"}]' WHERE address = 'S2'`);
    refused(await harness('S2').jorch('gate', 'ask', 'closure'), 'nothing-to-ask');
    project.move("UPDATE session SET background = '[]' WHERE address = 'S2'");
    await harness('S2').endTurn();
    refused(await project.close(), 'not-acknowledged');
  });

test('a reopened run is covered: its notice and jorch ack give the command, and gone, it is to be closed, not resumed',
  async (t) => {
    const project = await setUp(t);
    const { O, ahead, reopened, says, own, close, harness, dies, last, notices } = project;
    await reopened();
    await says('S2', 'Look again.'); // before the report: it does not count
    await ahead();
    assert.match(await own(), /^G2, the yes given ahead, covers S2: ask nothing, end your turn$/m);
    assert.equal((await last('report')).split('\nNext: ')[1], 'jorch close S2, on G2, the yes given ahead');
    assert.match(ok(await O.jorch('ack', 'S2')).stdout, /\nNext: jorch close S2, on G2, the yes given ahead$/m);
    await harness('S2').endTurn();
    await dies('S2');
    project.move("UPDATE session SET deadline = 0 WHERE address = 'S2'"); // whatever delay a closure would have
    ok(await O.jorch('status'));
    assert.deepEqual(await notices('interrupted'), []);
    ok(await close());
  });

test('a live run that the yes covers, gone, is still told: it is to be closed or resumed', async (t) => {
  const project = await setUp(t);
  const { O, ahead, finishes, dies, notices } = project;
  await ahead();
  await project.launch();
  await finishes();
  await dies('S2');
  ok(await O.jorch('status'));
  project.move("UPDATE session SET deadline = 0 WHERE address = 'S2'"); // the delay of its closure has passed
  ok(await O.jorch('status'));
  assert.match((await notices('interrupted'))[0].text, /\nNext: jorch close S2, or jorch resume S2/);
});

test('a report blocked is left out, as its notice and jorch ack say, and a report that is covered ends what was told before',
  async (t) => {
    const project = await setUp(t);
    const { O, ahead, reopened, own, harness, last, notices } = project;
    await reopened();
    await ahead();
    await own('S2', { Verdict: 'blocked', 'Open points': 'nothing lands' });
    const why = 'G2, the yes given ahead, leaves it out: S2 reports blocked';
    assert.match(await last('report'), new RegExp(`--send-back <reason or answer>\\. ${why}\n`));
    assert.match(ok(await O.jorch('ack', 'S2')).stdout, new RegExp(`^Only a send-back, or the human, moves the session on\\. ${why}$`, 'm'));
    await harness('S2').endTurn();
    refused(await project.close(), 'closure-needed', new RegExp(`${why}$`, 'm'));
    assert.deepEqual((await notices('closure-needed')).map(({ handled }) => handled), [0]);
    await own();
    assert.deepEqual((await notices('closure-needed')).map(({ handled }) => handled), [1]);
  });

test('a kept run that is blocked, and a talk that they keep, are told nothing', async (t) => {
  const project = await setUp(t);
  const { O, S, ahead, keep, talk, own, harness, notices } = project;
  await ahead();
  await project.launch();
  await keep();
  writeFileSync(project.out('report.md', 'S2'), ['Verdict: blocked', 'Integration: n/a', 'SHA: n/a', 'Open points: stuck',
    'Detail: x', 'Frictions: none', 'Review: n/a', 'Tests: n/a', ''].join('\n'));
  ok(await S.jorch('report', project.out('report.md', 'S2')));
  ok(await O.jorch('ack', 'S2'));
  assert.deepEqual(await notices('closure-needed'), []);
  await talk('CHAT', 'S3');
  await keep('S3');
  await own('S3');
  await harness('S3').endTurn();
  ok(await O.jorch('ack', 'S3'));
  assert.deepEqual(await notices('closure-needed', 'S3'), []);
});

test('a reopened run that the yes does not cover, gone, is told as interrupted', async (t) => {
  const project = await setUp(t);
  const { O, ahead, keep, reopened, own, harness, dies, notices } = project;
  await reopened();
  await ahead();
  await keep();
  assert.doesNotMatch(await own(), /covers/);
  await harness('S2').endTurn();
  await dies('S2');
  ok(await O.jorch('status'));
  assert.match((await notices('interrupted'))[0].text, /\nNext: jorch resume S2/);
});

test('the question ahead and its written form say what is covered, and name the runs that are left out', async (t) => {
  const project = await setUp(t);
  const { O, keep, launch } = project;
  await launch();
  await keep();
  const asked = JSON.parse(ok(await O.jorch('gate', 'ask', 'closure', '--ahead')).stdout).questions[0];
  assert.equal(asked.question, 'From now on, close each finished talk, framing or run, and each orchestrator that has handed its job \
over, without asking you? It holds until you take it back.\nS2 is left out: the last answer about it, G2, is no yes.');
  assert.equal(asked.options[0].description, 'Talks, framings and runs only when all their work is on the trunk. Conversations are \
kept, and you are told of each. None is closed this way if you wrote there after its report or its note.');
  await O.type('yes, close them from now on');
  const written = ok(await O.jorch('gate', 'yes', 'closure', '--ahead', '--words', 'yes, close them from now on')).stdout;
  assert.match(written, /^G4: yes given ahead, until the human takes it back: jorch gate withdraw G4 takes it back\.\nIt covers finished talks, framings and runs whose work is all on the trunk, and former orchestrators\.\nS2 is left out: the last answer about it, G2, is no yes\.\nNext: /);
});

// ---- Left out ----

test('words written since the report: ack sends the run to ask its own gate, and the reason is given everywhere', async (t) => {
  const project = await setUp(t);
  const { O, S, ahead, finishes, says, close, notices, last } = project;
  await ahead();
  await project.launch();
  await finishes();
  await says('S2', 'Not so fast.');
  const why = 'wrote in S2 since its report: human';
  const acked = ok(await O.jorch('ack', 'S2')).stdout;
  assert.match(acked, new RegExp(`^Next: ${asks()}\\. G1, the yes given ahead, leaves it out: ${why}$`, 'm'));
  assert.equal((await notices('closure-needed')).length, 1);
  assert.match((await last('closure-needed')), new RegExp(`${why}\\nNext: jorch gate ask closure`));
  const reason = new RegExp(`: ${asks()}\\. G1, the yes given ahead, leaves it out: ${why}\\. After a yes: `, 'm');
  refused(await close(), 'closure-needed', reason);
  assert.equal((await notices('closure-needed')).length, 1, 'told once');
  assert.match(await project.line(), reason);
  await project.gate(S, OWN_CLOSE, 'closure');
  await S.endTurn();
  ok(await close());
});

// The report of a live run that has merged, `OK`, so that its notice is all that the orchestrator reads of it.
const next = async (project) => (await project.last('report')).split('\nNext: ')[1];

test('nobody can tell who wrote in a live run: the notice of its OK report gives the reason, and no jorch close', async (t) => {
  const project = await setUp(t);
  const { O, ahead, harness, close, notices } = project;
  await ahead();
  await project.launch();
  await project.ready(WORK);
  ok(await project.integrate());
  const gone = (await project.rows('transcript')).filter((row) => row.session === 'S2');
  assert.ok(gone.length);
  for (const { path } of gone) rmSync(path, { force: true });
  ok(await project.report());
  const why = 'G1, the yes given ahead, leaves it out: wrote in S2 since its report: unknown';
  assert.equal(await next(project), `${asks()}. ${why}`);
  assert.equal((await notices('closure-needed')).length, 1);
  await harness('S2').endTurn();
  refused(await close(), 'closure-needed', new RegExp(`${why}\\. After a yes: `));
  assert.equal(ok(await O.jorch('ack', 'S2')).stdout.trim().split('\nNext: ')[1], `${asks()}. ${why}`);
});

test('a choice of its own open in a live run: the notice of its OK report says so under a yes ahead, and only then', async (t) => {
  const project = await setUp(t);
  const { O, S, ahead, close, notices } = project;
  await project.launch();
  const options = [{ label: 'One', description: 'The first.' }, { label: 'Two', description: 'The second.' }];
  const choice = project.text(JSON.stringify({ about: 'S2', subject: 'colour', question: 'Which colour?', options }));
  await project.ready(WORK);
  ok(await project.integrate());
  ok(await S.jorch('gate', 'ask', 'arbitration', '--file', choice));
  ok(await project.report());
  assert.equal(await next(project), 'jorch close S2'); // no yes is given ahead: as before
  await ahead();
  ok(await project.report({ Frictions: 'one' }));
  // Nobody has written there: it is not said to be left out.
  const waits = 'G2 waits for the human in S2: it is a choice that S2 has worded: an option picked in its window ends it, or words of '
    + 'the human there, which S2 records with `jorch decide --about S2 --subject colour --words "<their words>"`';
  const wait = `nothing now, jorch tells you once S2 is held back no more: ${waits}`;
  assert.equal(await next(project), wait);
  await S.endTurn();
  const refusal = await close();
  refused(refusal, 'gate-open');
  assert.equal(refusal.stderr.split('\n')[0], `refused: gate-open: ${wait}`);
  assert.equal(ok(await O.jorch('ack', 'S2')).stdout.trim().split('\nNext: ')[1], wait);
  assert.deepEqual(await notices('closure-needed'), []);
});

test('commits that only a closure looks for, those of a submodule: the notice of the OK report of a live run names them', async (t) => {
  const project = await setUp(t);
  const { ahead, close } = project;
  await ahead();
  await project.launch();
  await project.ready(WORK);
  ok(await project.integrate());
  // Where git keeps the repository of a submodule of this worktree, with one commit that no remote has.
  const sub = join(project.repo, '.git/worktrees/S2/modules/lib');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test', ...args],
    { env: cleanEnv(), encoding: 'utf8', input: '' }).trim();
  git('init', '-q', '--bare', sub);
  const made = git('-C', sub, 'commit-tree', git('-C', sub, 'mktree'), '-m', 'kept nowhere else');
  git('-C', sub, 'update-ref', 'refs/heads/main', made);
  ok(await project.report());
  const why = new RegExp(`^jorch ack S2 --send-back <reason>: commits of S2 missing from dev, or on no remote: ${made} in `);
  assert.match(await next(project), why);
  await project.S.endTurn();
  refused(await close(), 'in-flight', new RegExp(made));
});

test('a run is told nothing while its closure question is open, nor without a yes ahead for words written there', async (t) => {
  const project = await setUp(t);
  const { O, S, keep, says, finishes, notices } = project;
  await project.launch();
  await finishes();
  await says('S2', 'Not so fast.'); // after its report, and no yes is given ahead
  assert.match(ok(await O.jorch('ack', 'S2')).stdout, /^Next: jorch close S2$/m);
  assert.deepEqual(await notices('closure-needed'), []);
  await keep();
  ok(await S.jorch('gate', 'ask', 'closure'));
  ok(await O.jorch('ack', 'S2'));
  assert.deepEqual(await notices('closure-needed'), []);
});

test('a run whose own closure question is on screen stays, and a later yes ahead does not close it', async (t) => {
  const project = await setUp(t);
  const { O, S, ahead, says, finishes, close, stateOf } = project;
  await project.launch();
  await says('S2', 'Keep the old parser.');
  await finishes();
  const asked = JSON.parse(ok(await S.jorch('gate', 'ask', 'closure')).stdout);
  await ahead();
  refused(await close(), 'gate-open', /G2 waits for the human in S2/);
  assert.match(ok(await O.jorch('ack', 'S2')).stdout, /^Next: nothing now, jorch tells you once S2 is held back no more\. G3, the yes given ahead, leaves it out: G2 waits/m);
  await S.answer(asked, OWN_KEEP);
  await S.endTurn();
  ok(await O.jorch('status'));
  assert.equal(await stateOf(), 'active');
});

test('what is not on the trunk holds back a live run as before, whatever the yes', async (t) => {
  const project = await setUp(t);
  const { ahead, finishes, close, write } = project;
  await ahead();
  await project.launch();
  await finishes();
  write({ 'src/more.mjs': '' });
  refused(await close(), 'in-flight', /jorch ack S2 --send-back <reason>: files not committed/);
});

test('a plan that is not done keeps the run out, and so does a report that is not done', async (t) => {
  const project = await setUp(t);
  const { O, S, ahead, says, finishes, close } = project;
  await ahead();
  await project.launch();
  await says('S2', 'Keep the old parser.');
  await finishes();
  project.move("UPDATE plan SET state = 'running'");
  refused(await close(), 'not-done', /plan "running"/);
  assert.match(ok(await O.jorch('ack', 'S2')).stdout, /G1, the yes given ahead, leaves it out: its plan is "running"$/m);
  project.move("UPDATE plan SET state = 'done'");
  project.move("UPDATE report SET verdict = 'blocked' WHERE session = 'S2'");
  refused(await close(), 'not-done', /report "blocked"/);
  ok(await S.jorch('gate', 'ask', 'closure')); // it asks its own gate, as today
});

test('what waits for a session holds its closure back, nothing to do now, and only while its harness lives', async (t) => {
  const project = await setUp(t);
  const { O, ahead, talk, own, harness, question, close, dies, line } = project;
  await ahead();
  await talk();
  await own();
  await harness('S2').endTurn();
  question('S1', 'S2');
  const waits = /: nothing now, jorch tells you once S2 is held back no more\. G1, the yes given ahead, leaves it out: Q1 waits for your answer: jorch answer 1 --file <text>$/m;
  refused(await close(), 'pending', waits);
  assert.doesNotMatch((await close()).stderr, /send-back/);
  assert.match(await line(), /^refused: pending: nothing now, jorch tells you once S2 is held back no more\. G1, the yes given ahead, leaves it out: Q1 waits/);
  const all = await O.jorch('gate', 'ask', 'closure', '--all');
  refused(all, 'nothing-to-close', /S2 is left out: nothing now, jorch tells you once S2 is held back no more\. G1, the yes given ahead, leaves it out: Q1 waits for your answer/);
  assert.match(ok(await O.jorch('ack', 'S2')).stdout,
    /^Next: nothing now, jorch tells you once S2 is held back no more\. G1, the yes given ahead, leaves it out: Q1 waits/m);
  await dies('S2');
  ok(await close());
});

test('what waits for a run holds it back even when its harness is gone: it is resumed, and reads it', async (t) => {
  const project = await setUp(t);
  const { ahead, says, finishes, question, close, dies } = project;
  await ahead();
  await project.launch();
  await says('S2', 'Keep the old parser.');
  await finishes();
  question('S1', 'S2');
  await dies('S2');
  refused(await close(), 'pending', /: nothing now, jorch tells you once S2 is held back no more\. G1, the yes given ahead, leaves it out: Q1 waits/);
  // The command of the human is held back too, by what waits for the session.
  refused(await project.H('close', 'S2'), 'pending', /: try again later, G1 closes it then: Q1 waits/);
});

test('a session whose own question is open waits for the answer, its harness gone or not', async (t) => {
  const project = await setUp(t);
  const { ahead, talk, own, harness, question, close, dies } = project;
  await ahead();
  await talk();
  await own();
  await harness('S2').endTurn();
  question('S2', 'S1');
  refused(await close(), 'pending', /your question Q1 is open/);
  await dies('S2');
  refused(await close(), 'pending', /your question Q1 is open/);
});

test('a run in which nobody has written, with something waiting, is refused as before, send-back first', async (t) => {
  const project = await setUp(t);
  const { O, ahead, finishes, question, close } = project;
  await ahead();
  await project.launch();
  await finishes();
  question('S1', 'S2');
  refused(await close(), 'pending', /: jorch ack S2 --send-back <reason>: Q1 waits/);
  assert.match(ok(await O.jorch('ack', 'S2')).stdout, /^Next: jorch ack S2 --send-back <reason>: Q1 waits/m);
});

test('a reopened run whose work is not on the trunk is left to its own gate, and its yes keeps the worktree', async (t) => {
  const project = await setUp(t);
  const { O, ahead, reopened, own, harness, close, last, notices } = project;
  await reopened();
  await ahead();
  project.write({ 'notes.md': 'half\n' });
  assert.doesNotMatch(await own(), /covers/);
  const why = 'G2, the yes given ahead, leaves it out: files not committed in [^\\n]*: notes\\.md';
  assert.match(await last('report'), new RegExp(`\nNext: ${asks()}\\. ${why}$`));
  assert.match(ok(await O.jorch('ack', 'S2')).stdout, new RegExp(`^Next: ${asks()}\\. ${why}$`, 'm'));
  await harness('S2').endTurn();
  refused(await close(), 'closure-needed', new RegExp(`${why}\\. After a yes: `));
  assert.equal((await notices('closure-needed')).length, 1);
  await project.gate(harness('S2'), OWN_CLOSE, 'closure');
  await harness('S2').endTurn();
  assert.match(ok(await close()).stdout, /Only the human removes what is kept/);
  assert.equal(project.left().folder, true);
});

test('a talk with work that is not on the trunk is announced by --all, with what it is, and a yes keeps its worktree', async (t) => {
  const project = await setUp(t);
  const { O, ahead, talk, own, harness, close, last } = project;
  await ahead();
  await talk();
  await talk('OTHER', 'S3');
  project.write({ 'notes.md': 'half\n' });
  assert.doesNotMatch(await own(), /covers/);
  await own('S3');
  await harness('S2').endTurn();
  await harness('S3').endTurn();
  const why = 'G1, the yes given ahead, leaves it out: files not committed';
  assert.match(await last('report'), new RegExp(`Next: jorch gate ask closure --all --announce, then say it, whatever runs\\. ${why}`));
  refused(await close(), 'closure-needed', new RegExp(`: jorch gate ask closure --all --announce, then say it, whatever runs\\. ${why} in .*: notes\\.md$`, 'm'));
  const { stdout, stderr } = ok(await O.jorch('gate', 'ask', 'closure', '--all'));
  const asked = JSON.parse(stdout);
  assert.match(asked.questions[0].question, /^Close this finished session\?\nS2 CHAT, talk, not on the trunk: files not committed in .*: notes\.md$/);
  assert.match(stderr, /S3 is left out: G1, the yes given ahead, closes it: jorch close S3/);
  await O.answer(asked, AHEAD);
  ok(await O.jorch('status'));
  assert.match(ok(await close()).stdout, /Only the human removes what is kept/);
});

test('a long list of files off the trunk is cut in the question, and a session left out by their keep names none', async (t) => {
  const project = await setUp(t);
  const { O, ahead, keep, talk, own, harness } = project;
  await ahead();
  await talk();
  await talk('OTHER', 'S3');
  project.write(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`a-rather-long-note-${i}.md`, 'half\n'])));
  await own();
  await own('S3');
  await harness('S2').endTurn();
  await harness('S3').endTurn();
  await keep('S3');
  await own('S3', { Frictions: 'one' });
  await harness('S3').endTurn();
  const [, first, second] = JSON.parse(ok(await O.jorch('gate', 'ask', 'closure', '--all')).stdout).questions[0].question.split('\n');
  const [before, named] = first.split(', not on the trunk: ');
  assert.deepEqual([before, named.length, named.slice(-3)], ['S2 CHAT, talk', 203, '...']);
  assert.equal(second, 'S3 OTHER, talk');
});

// ---- Kept open ----

test('a run kept open before its report is told to ask its own gate, and closes on no criteria and no yes ahead', async (t) => {
  const project = await setUp(t);
  const { H, O, S, ahead, keep, finishes, close, notices, last, closures } = project;
  await ahead();
  await project.launch();
  await keep();
  assert.doesNotMatch(await finishes(), /covers/);
  assert.equal((await last('report')).split('\nNext: ')[1], `${asks()}. G1, the yes given ahead, leaves it out: the human keeps it open (G3)`);
  assert.equal((await notices('closure-needed')).length, 1);
  refused(await close(), 'closure-needed', /: nothing: S2 asks its own closure gate\. G1, the yes given ahead, leaves it out: the human keeps it open \(G3\)\. After a yes: [^\n]*abandon S2$/m);
  refused(await O.jorch('gate', 'yes', 'S2', '--words', 'Leave S2 open.'), 'not-a-talk');
  await project.gate(S, OWN_CLOSE, 'closure');
  await S.endTurn();
  ok(await close());
  assert.equal((await closures()).filter((row) => row.session === 'S2').length, 1);
});

test('without any yes ahead, a kept run in which nobody has written does not close on criteria; the command of the human does',
  async (t) => {
    const project = await setUp(t);
    const { H, O, keep, finishes, close, notices } = project;
    await project.launch();
    await finishes();
    await keep(); // after its report
    refused(await close(), 'closure-needed', /: nothing: S2 asks its own closure gate: the human keeps it open \(G2\)\. After a yes: /);
    assert.equal((await notices('closure-needed')).length, 1);
    assert.match(ok(await O.jorch('ack', 'S2')).stdout, /^Next: nothing: S2 asks its own closure gate: the human keeps it open \(G2\)$/m);
    ok(await H('close', 'S2'));
  });

test('a kept run with an anomaly: nothing is sent until it is read', async (t) => {
  const project = await setUp(t);
  const { O, S, keep, notices, last } = project;
  await project.launch();
  await keep();
  project.commit({ 'NOTES.md': 'out of the scope\n' });
  await project.finishes();
  assert.match(await last('report'), /--send-back <reason or answer>\. Once acknowledged: nothing: S2 asks its own closure gate: the human keeps it open \(G2\)\n/);
  assert.deepEqual(await notices('closure-needed'), []);
  ok(await O.jorch('ack', 'S2'));
  assert.equal((await notices('closure-needed')).length, 1);
});

test('answered "Keep it open" to its own question, a run does not close on criteria once it has reported again', async (t) => {
  const project = await setUp(t);
  const { O, S, finishes, close, notices, last } = project;
  await project.launch();
  await finishes();
  await project.gate(S, OWN_KEEP, 'closure');
  await S.endTurn();
  ok(await project.report({ Frictions: 'one' }));
  await S.endTurn();
  assert.equal((await notices('closure-needed')).length, 1);
  refused(await close(), 'closure-needed', /: nothing: S2 asks its own closure gate: the human keeps it open \(G2\)/);
});

test('what the human keeps of a run follows it through a handover', async (t) => {
  const project = await setUp(t);
  const { O, harness, keep, finishes, close, notices } = project;
  await project.launch();
  await keep();
  ok(await harness('S2').jorch('handover', '--note', project.text('Go on.')));
  await harness('S2').endTurn();
  ok(await harness('S3').jorch('takeover'));
  // It goes on in the worktree of the first one.
  ok(await harness('S3').jorch('task', 'start'));
  const head = project.commit(WORK, 'S2');
  ok(await harness('S3').jorch('task', 'check'));
  project.review(head, 'S3');
  ok(await project.integrate('S3'));
  ok(await project.report({}, 'S3'));
  await harness('S3').endTurn();
  assert.equal((await notices('closure-needed', 'S3')).length, 1);
  refused(await close('S3'), 'closure-needed', /: nothing: S3 asks its own closure gate: the human keeps it open \(G2\)/);
});
