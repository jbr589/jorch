// The notice `may-close`: under a yes ahead, the orchestrator is told nothing now of a session that something holds back, then told
// once when it is held back no more. S1 is the orchestrator, S2 the session. Each test counts what the orchestrator receives of
// `may-close` and `gate-decided`.
import { WORK, ok, refused, startProject, until } from '../helpers/e2e.mjs';
import { seed } from '../helpers/repo.mjs';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';

const AHEAD = 'Close them (Recommended)';
const WAIT = 'nothing now, jorch tells you once S2 is held back no more';
const FREE = 'may-close S2: S2 is held back no more | Next: jorch close S2';
const OVER = 'may-close S2: the yes given ahead is over | Next: jorch close S2';
const CHOICE = { about: 'S2', subject: 'colour', question: 'Which colour?',
  options: [{ label: 'One', description: 'The first.' }, { label: 'Two', description: 'The second.' }] };

// A session that has reported `done` and ended its turn. `column`: a live run, a talk. `written`: the human has written in the
// run before its report. `ahead: false`: no yes is given ahead. `before(s)` runs just before the report.
// `odd`: a line of the run, before its report, of which nobody can tell who wrote it: it does not close on criteria.
async function setUp(t, column = 'live', { written = false, odd = false, ahead = true, before, files } = {}) {
  const project = await startProject(t);
  const { H, O, S, harness } = project;
  const s = { project, O, S, H, talk: column === 'talk', own: harness('S2'), filed: 0 };
  s.move = (sql, ...values) => seed(project.registry(), (tx) => void tx.run(sql, ...values));
  s.file = async (changes = {}) => {
    const given = { Frictions: `friction ${++s.filed}`, ...changes };
    if (column === 'live') return ok(await project.report(given));
    const fields = { Verdict: 'done', Integration: 'n/a', SHA: 'n/a', 'Open points': 'none', Detail: 'd', Review: 'n/a', Tests: 'n/a',
      ...given };
    const file = project.out('report.md');
    writeFileSync(file, Object.entries(fields).map(([label, text]) => `${label}: ${text}\n`).join(''));
    return ok(await s.own.jorch('report', file));
  };
  if (column === 'talk') {
    ok(await H('talk', 'CHAT'));
    await until('the turn of the talk', async () => (await project.session('S2')).turn === 1);
    if (files) s.head = project.commit(files);
  } else {
    await project.launch();
    if (written || odd) {
      await S.type('Keep the old parser.', odd ? { origin: 'elsewhere' } : {});
      await S.endTurn();
    }
    await project.ready(WORK);
    ok(await project.integrate());
  }
  if (ahead) await project.gate(O, AHEAD, 'closure', '--ahead');
  await before?.(s);
  await s.file();
  await s.own.endTurn();
  s.yes = (await project.rows('gate')).find((row) => row.type === 'closure' && row.target === 'S0')?.id;
  const notices = async () => (await project.rows('notice')).filter((row) => row.kind === 'may-close');
  s.notices = notices;
  s.held = async () => (await notices()).filter((row) => !row.handled && row.attempt !== null).length;
  s.open = async () => (await notices()).filter((row) => !row.handled).length;
  // Whatever a command of the orchestrator gives it, so far.
  s.got = async () => {
    ok(await O.jorch('gate', 'list'));
    return (await project.rows('notice')).filter((row) => row.recipient === 'S0' && row.marks
      && ['may-close', 'gate-decided'].includes(row.kind)).map((row) => `${row.kind} ${row.object}: ${row.text.replace('\n', ' | ')}`);
  };
  s.close = async () => ok(await O.jorch('close', 'S2'));
  return s;
}

const gateOfS2 = async (s) => {
  const asked = JSON.parse(ok(await s.own.jorch('gate', 'ask', 'arbitration', '--file', s.project.text(JSON.stringify(CHOICE)))).stdout);
  s.gate = (await s.project.rows('gate')).at(-1).id;
  return asked;
};
// A request that waits for the session. One that has reported takes none any more: it is written by hand, as one that the
// orchestrator had sent before.
const ask = async (s) => {
  s.move(`INSERT INTO request (type, sender, addressee, text, repo, deadline)
    VALUES ('question', 'S1', 'S2', 'Why?', (SELECT repo FROM session WHERE address = 'S2'), ?)`, Date.now() + 3_600_000);
  s.request = (await s.project.rows('request')).at(-1).id;
  ok(await s.O.jorch('gate', 'list')); // somebody looks
};
const answer = async (s) => ok(await s.own.jorch('answer', String(s.request), '--file', s.project.text('Because.')));
// A question of the session to the orchestrator.
const question = async (s) => {
  ok(await s.own.jorch('request', 'JORCH', 'question', '--file', s.project.text('Why?')));
  s.request = (await s.project.rows('request')).at(-1).id;
};
// Answered, then read by the session: until then, the answer waits for it.
const answerIt = async (s) => {
  ok(await s.O.jorch('answer', String(s.request), '--file', s.project.text('Because.')));
  assert.equal(await s.held(), 1, 'the answer waits for the session');
  const { id } = (await s.project.rows('notice')).find((row) => row.kind === 'answer' && !row.handled);
  ok(await s.own.jorch('ack', String(id)));
};
const refusedWaiting = async (s, code, why) => {
  const result = await s.O.jorch('close', 'S2');
  refused(result, code);
  assert.equal(result.stderr.split('\n')[0], `refused: ${code}: ${WAIT}. G${s.yes}, the yes given ahead, leaves it out: ${why}`);
};

// ---- A question of the session to the human ----

test('its question answered in the dialog: gate-decided tells, and nothing else', async (t) => {
  let asked;
  const s = await setUp(t, 'live', { before: async (one) => (asked = await gateOfS2(one)) });
  assert.equal(await s.held(), 1);
  assert.deepEqual(await s.got(), [], 'held: not given');
  await s.own.answer(asked, 'Two');
  await s.own.endTurn();
  assert.deepEqual(await s.got(), [`gate-decided G${s.gate}: G${s.gate} (arbitration, S2): "Two" | Next: jorch close S2`]);
  assert.equal(await s.open(), 0);
  await s.close();
});

test('its question ended by words, which tells nobody: may-close, once', async (t) => {
  const s = await setUp(t, 'live', { before: gateOfS2 });
  refused(await s.O.jorch('close', 'S2'), 'gate-open', new RegExp(`: ${WAIT}: G\\d+ waits for the human in S2`));
  await s.own.type('Keep the choice as it is.');
  ok(await s.own.jorch('decide', '--about', 'S2', '--subject', 'colour', '--words', 'Keep the choice as it is.'));
  await s.own.endTurn();
  assert.deepEqual(await s.got(), [FREE]);
  assert.deepEqual(await s.got(), [FREE]);
  assert.equal(await s.open(), 1);
  // Without judging whether it will pass: here the run has its own gate to ask.
  refused(await s.O.jorch('close', 'S2'), 'closure-needed', /: nothing: S2 asks its own closure gate/);
});

test('its acceptance question answered, which the session alone is told: may-close', async (t) => {
  let asked;
  const before = async (one) => {
    one.project.review(one.head);
    const review = one.project.out('review.md', 'S2');
    const args = ['gate', 'ask', 'acceptance', '--file', one.project.text('Run it.'), '--review', review];
    asked = JSON.parse(ok(await one.own.jorch(...args)).stdout);
  };
  const s = await setUp(t, 'talk', { files: WORK, before });
  assert.equal(await s.held(), 1);
  assert.deepEqual(await s.got(), []);
  await s.own.answer(asked, asked.questions[0].options[0].label);
  await s.own.endTurn();
  assert.deepEqual(await s.got(), [FREE]);
});

test('its closure gate answered "Keep it open": nothing is told', async (t) => {
  const s = await setUp(t, 'live');
  await s.S.type('One more thing.');
  await s.S.endTurn();
  const asked = JSON.parse(ok(await s.own.jorch('gate', 'ask', 'closure')).stdout);
  assert.deepEqual(await s.got(), []);
  assert.equal(await s.held(), 1);
  await s.own.answer(asked, asked.questions[0].options[1].label);
  await s.own.endTurn();
  assert.deepEqual(await s.got(), []);
  assert.equal(await s.open(), 0);
});

test('a yes to its closure gate: gate-decided tells, and nothing else', async (t) => {
  const s = await setUp(t, 'live');
  await s.S.type('One more thing.');
  await s.S.endTurn();
  const asked = JSON.parse(ok(await s.own.jorch('gate', 'ask', 'closure')).stdout);
  assert.deepEqual(await s.got(), []);
  assert.equal(await s.held(), 1);
  await s.own.answer(asked, asked.questions[0].options[0].label);
  await s.own.endTurn();
  const given = await s.got();
  assert.equal(given.length, 1);
  assert.match(given[0], /^gate-decided G\d+: G\d+ \(closure, S2\): ".*" \| Next: run jorch close S2$/);
  assert.equal(await s.open(), 0);
});

// ---- A request ----

test('a request to the session answered: one notice, held until then', async (t) => {
  const s = await setUp(t);
  await ask(s);
  assert.equal(await s.held(), 1);
  assert.deepEqual(await s.got(), []);
  // A live run that closes on criteria is sent back: `jorch close` says no "nothing now".
  refused(await s.O.jorch('close', 'S2'), 'pending', /: jorch ack S2 --send-back <reason>: Q1 waits for your answer/);
  await answer(s);
  assert.deepEqual(await s.got(), [FREE]);
  await s.close();
});

test('its own question answered, in a run written in: one notice', async (t) => {
  const s = await setUp(t, 'live', { written: true });
  await question(s);
  await refusedWaiting(s, 'pending', 'your question Q1 is open: wait for its answer, or jorch request --withdraw 1');
  assert.equal(await s.held(), 1);
  assert.deepEqual(await s.got(), []);
  await answerIt(s);
  assert.deepEqual(await s.got(), [FREE]);
});

test('its own question holds no notice of a run on criteria, which it does not hold back', async (t) => {
  const s = await setUp(t);
  await question(s);
  assert.deepEqual(await s.got(), []);
  assert.equal((await s.notices()).length, 0);
  await s.close();
});

test('a gate of a run on criteria, then its own question: released once the gate ends', async (t) => {
  const s = await setUp(t, 'live', { before: gateOfS2 });
  refused(await s.O.jorch('close', 'S2'), 'gate-open', new RegExp(`: ${WAIT}: G\\d+ waits`));
  await question(s);
  s.move("UPDATE gate SET state = 'lapsed' WHERE id = ?", s.gate);
  assert.deepEqual(await s.got(), [FREE]);
  await s.close();
});

// ---- The turn, the background, the yes, the harness ----

for (const [what, set] of [['turn still runs', 'turn = 1'], ['background never ends', `turn = 0, background = '[{"id":"b1"}]'`]]) {
  test(`a ${what} when the obstacle ends: the notice comes at once`, async (t) => {
    const s = await setUp(t);
    await ask(s);
    s.move(`UPDATE session SET ${set} WHERE address = 'S2'`);
    await answer(s);
    assert.deepEqual(await s.got(), [FREE]);
  });
}

test('a held notice is neither given nor late, and its delays start at its release', async (t) => {
  const s = await setUp(t);
  await ask(s);
  const old = Date.now() - 86_400_000;
  s.move("UPDATE notice SET at = ?, since = ? WHERE kind = 'may-close'", old, old);
  assert.deepEqual(await s.got(), []);
  const late = async () => (await s.project.rows('notice')).filter((row) => row.kind === 'late' && row.text.includes('may-close'));
  assert.deepEqual(await late(), []);
  const before = Date.now();
  await answer(s);
  const released = (await s.notices()).at(-1);
  assert.equal(released.attempt, null);
  assert.ok(released.at >= before, 'written anew');
  assert.deepEqual(await late(), []);
});

test('a new report meanwhile, with an anomaly: closed, and written anew once it is read', async (t) => {
  const s = await setUp(t);
  await ask(s);
  await answer(s);
  await ask(s);
  assert.equal(await s.held(), 1);
  s.move(`INSERT INTO gate (session, type, repo, target, subject, question, options, asks, state)
    VALUES ('S2', 'arbitration', (SELECT repo FROM session WHERE address = 'S2'), 'S2', 'proof', '', '[]', 1, 'lapsed')`);
  s.move(`INSERT INTO notice (recipient, kind, object, text, handled)
    VALUES ('H', 'gate-unproven', (SELECT 'G' || max(id) FROM gate), 'unproven', 1)`);
  await answer(s);
  await s.file();
  assert.equal(await s.open(), 0, 'not read yet');
  await ask(s);
  assert.equal(await s.open(), 0);
  ok(await s.O.jorch('ack', 'S2'));
  assert.equal(await s.held(), 1);
});

test('a session sent back meanwhile: closed, and nothing is told', async (t) => {
  const s = await setUp(t);
  await ask(s);
  ok(await s.O.jorch('ack', 'S2', '--send-back', 'finish it'));
  assert.equal(await s.open(), 0);
  await answer(s);
  assert.deepEqual(await s.got(), []);
});

test('a yes ahead given after the report, while something waits: written then, and released once', async (t) => {
  const s = await setUp(t, 'talk', { ahead: false });
  await ask(s);
  assert.equal((await s.notices()).length, 0);
  await s.project.gate(s.O, AHEAD, 'closure', '--ahead');
  assert.equal(await s.held(), 1);
  assert.deepEqual(await s.got(), []);
  await answer(s);
  assert.deepEqual(await s.got(), [FREE]);
});

test('a written yes ahead after the report of a run written in, with its own question open: it reads who wrote', async (t) => {
  const s = await setUp(t, 'live', { written: true, ahead: false });
  await question(s);
  assert.equal((await s.project.session('S2')).interactive, 0, 'nothing has read it yet');
  await s.O.type('yes, close them from now on');
  ok(await s.O.jorch('gate', 'yes', 'closure', '--ahead', '--words', 'yes, close them from now on'));
  await s.O.endTurn();
  assert.equal(await s.held(), 1);
  await answerIt(s);
  assert.deepEqual(await s.got(), [FREE]);
});

test('a yes ahead that ends while something still waits: one notice, however often it is looked at', async (t) => {
  const s = await setUp(t);
  await ask(s);
  await s.got();
  assert.equal((await s.notices()).length, 1, 'held once, not at each look');
  s.move('UPDATE gate SET subject = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), s.yes);
  assert.deepEqual(await s.got(), [OVER]);
  assert.deepEqual(await s.got(), [OVER]);
  assert.equal((await s.notices()).length, 2, 'the held one, and its release');
  assert.equal(await s.open(), 1);
});

test('a talk whose harness dies while something waits for it: released', async (t) => {
  const s = await setUp(t, 'talk');
  await ask(s);
  await until('the held notice', async () => (await s.got(), await s.held()) === 1);
  await s.own.die();
  await until('the end of the harness', async () => (await s.got()).length);
  assert.deepEqual(await s.got(), [FREE]);
});

for (const acknowledged of [false, true]) {
  test(`a second obstacle after the delivery, ${acknowledged ? 'acknowledged' : 'open'}: told like the first`, async (t) => {
    const s = await setUp(t);
    await ask(s);
    await answer(s);
    assert.deepEqual(await s.got(), [FREE]);
    const first = (await s.notices()).at(-1).id;
    if (acknowledged) ok(await s.O.jorch('ack', String(first)));
    await ask(s);
    assert.equal(await s.held(), 1);
    assert.equal(await s.open(), 1, 'the delivered one is closed');
    assert.equal((await s.notices()).find((row) => row.id === first).handled, 1);
    await answer(s);
    assert.deepEqual(await s.got(), [FREE, FREE]);
    assert.equal(await s.open(), 1);
  });
}

// ---- What a human has written, or keeps ----

for (const what of ['words since the report', 'a run that they keep open']) {
  test(`a live run with a question open and ${what}: jorch close has it ask its own gate`, async (t) => {
    const s = await setUp(t, 'live', { before: gateOfS2 });
    if (what === 'words since the report') {
      await s.S.type('Not so fast, keep port 80.');
      await s.S.endTurn();
    } else {
      await s.O.type('Leave S2 open.');
      ok(await s.O.jorch('gate', 'keep', 'S2', '--words', 'Leave S2 open.'));
      await s.O.endTurn();
    }
    assert.equal(await s.held(), 1);
    s.move("UPDATE gate SET state = 'lapsed' WHERE id = ?", s.gate);
    assert.deepEqual(await s.got(), [FREE]);
    refused(await s.O.jorch('close', 'S2'), 'closure-needed', /: nothing: S2 asks its own closure gate/);
    ok(await s.own.jorch('gate', 'ask', 'closure'));
  });
}

test('for a session that the human keeps open, only a question to them counts', async (t) => {
  const s = await setUp(t);
  await s.O.type('Leave S2 open.');
  ok(await s.O.jorch('gate', 'keep', 'S2', '--words', 'Leave S2 open.'));
  await s.O.endTurn();
  await ask(s);
  await question(s);
  assert.equal((await s.notices()).length, 0);
});

test('a talk kept open since its report gets no notice, and its act promises none', async (t) => {
  const s = await setUp(t, 'talk');
  await gateOfS2(s);
  assert.equal(await s.held(), 1);
  await s.O.type('Leave S2 open.');
  ok(await s.O.jorch('gate', 'keep', 'S2', '--words', 'Leave S2 open.'));
  await s.O.endTurn();
  assert.equal(await s.open(), 0);
  const before = (await s.notices()).length;
  const result = await s.O.jorch('close', 'S2');
  refused(result, 'gate-open', /: nothing now\. G\d+, the yes given ahead, leaves it out: G\d+ waits for the human in S2/);
  assert.equal((await s.notices()).length, before, 'nothing is written, even for a moment');
  s.move("UPDATE gate SET state = 'lapsed' WHERE id = ?", s.gate);
  assert.deepEqual(await s.got(), []);
});

test('without a yes ahead, a kept run with a question open is told nothing now, with no promise and no notice', async (t) => {
  const s = await setUp(t, 'live', { ahead: false, before: gateOfS2 });
  await s.O.type('Leave S2 open.');
  ok(await s.O.jorch('gate', 'keep', 'S2', '--words', 'Leave S2 open.'));
  await s.O.endTurn();
  refused(await s.O.jorch('close', 'S2'), 'gate-open', /: nothing now: G\d+ waits for the human in S2/);
  assert.equal((await s.notices()).length, 0);
});

// ---- A handover of the orchestrator ----

test('a handover of the orchestrator while the notice is held: the new one gets it', async (t) => {
  const s = await setUp(t);
  await ask(s);
  const { project, O } = s;
  ok(await O.jorch('handover', '--note', project.text('S2 is held back.')));
  await O.endTurn();
  const next = project.harness('S3');
  ok(await next.jorch('takeover'));
  await answer(s);
  ok(await next.jorch('gate', 'list'));
  const given = (await s.notices()).filter((row) => row.marks);
  assert.deepEqual(given.map((row) => [row.recipient, row.text]), [['S0', 'S2 is held back no more\nNext: jorch close S2']]);
  ok(await next.jorch('close', 'S2'));
});

// ---- Written at once ----

for (const [place, say] of [
  ['jorch close', async (s) => refused(await s.O.jorch('close', 'S2'), 'pending', new RegExp(WAIT))],
  ['jorch status', async (s) => assert.match(ok(await s.H('status')).stdout, new RegExp(`closure: refused: pending: ${WAIT}`))],
]) {
  test(`${place} saying "nothing now" holds the notice at once, which no look of jorch wait would`, async (t) => {
    const s = await setUp(t, 'live', { odd: true });
    await question(s);
    assert.deepEqual(await s.got(), []);
    assert.equal((await s.notices()).length, 0, 'the registry alone does not say who wrote');
    await say(s);
    assert.equal(await s.held(), 1);
    await answerIt(s);
    assert.deepEqual(await s.got(), [FREE]);
  });
}

test('jorch ack and the report say "nothing now" and hold the notice in their own transaction', async (t) => {
  const s = await setUp(t);
  // What a notice is written by: the act of the event that ends its transaction.
  s.move(`CREATE TRIGGER by AFTER INSERT ON event WHEN NEW.act IN ('report', 'ack') BEGIN
    UPDATE notice SET text = text || ' [' || NEW.act || ']' WHERE kind = 'may-close' AND handled = 0 AND text NOT LIKE '%]'; END`);
  await gateOfS2(s);
  s.move("UPDATE notice SET handled = 1 WHERE kind = 'may-close'");
  await s.file();
  assert.match((await s.notices()).at(-1).text, /\[report\]$/);
  s.move("UPDATE notice SET handled = 1 WHERE kind = 'may-close'");
  assert.match(ok(await s.O.jorch('ack', 'S2')).stdout, new RegExp(`Next: ${WAIT}`));
  assert.match((await s.notices()).at(-1).text, /\[ack\]$/);
});

// A look of jorch that fails, here on a dialog of the orchestrator that cannot be read, writes nothing: what is left is what the
// command has written itself.
test('the refusal of a question to the human holds the notice by itself', async (t) => {
  const s = await setUp(t, 'live', { before: gateOfS2 });
  s.move("UPDATE notice SET handled = 1 WHERE kind = 'may-close'");
  s.move("UPDATE session SET dialog = '{' WHERE address = 'S1'");
  refused(await s.O.jorch('close', 'S2'), 'gate-open', new RegExp(WAIT));
  assert.equal(await s.held(), 1);
});

// ---- What the notice is about ----

for (const [what, sql] of [['report that is not done', "UPDATE report SET verdict = 'blocked' WHERE session = 'S2'"],
  ['plan that is not done', "UPDATE plan SET state = 'running'"]]) {
  test(`a ${what} closes the notice, and nothing is told`, async (t) => {
    const s = await setUp(t);
    await ask(s);
    assert.equal(await s.held(), 1);
    s.move(sql);
    await answer(s);
    assert.deepEqual(await s.got(), []);
    assert.equal(await s.open(), 0);
  });
}

test('what waits for a run holds it back even when its harness is gone', async (t) => {
  const s = await setUp(t);
  await ask(s);
  await s.own.die();
  await until('the end of the harness', async () => ok(await s.H('status')).stdout.includes('interrupted'));
  assert.deepEqual(await s.got(), []);
  assert.equal(await s.held(), 1);
});

test('a jorch wait holds the notice of a talk, and of a run known as written in, for their own question', async (t) => {
  for (const column of ['talk', 'live']) {
    const s = await setUp(t, column, { written: column === 'live' });
    if (column === 'live') {
      ok(await s.H('status')); // it reads who wrote, and keeps it
      assert.equal((await s.project.session('S2')).interactive, 1);
    }
    await question(s);
    assert.deepEqual(await s.got(), []);
    assert.equal(await s.held(), 1, column);
    assert.equal((await s.notices()).length, 1, column);
  }
});

test('the notice is closed by the orchestrator, or once its cause ends', async (t) => {
  const s = await setUp(t);
  await ask(s);
  await answer(s);
  const { id } = (await s.notices()).at(-1);
  refused(await s.own.jorch('ack', String(id)), 'not-yours',
    new RegExp(`notice ${id} is addressed to the orchestrator, who closes it with jorch ack ${id}, unless its cause ends first`));
});

test('a run that is closed, then reopened, has no notice for what waits for it', async (t) => {
  const s = await setUp(t);
  await s.close();
  ok(await s.H('reopen', 'S2'));
  await until('the turn of S2', async () => (await s.project.session('S2')).turn === 1);
  await ask(s);
  assert.equal((await s.notices()).length, 0);
});

test('closed, a session keeps no notice open', async (t) => {
  const s = await setUp(t);
  await ask(s);
  await answer(s);
  assert.equal(await s.open(), 1);
  await s.close();
  await s.got();
  assert.equal(await s.open(), 0);
});
