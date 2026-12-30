// A trial put off, and the trials left after the merge: when a plan is tried, what the human puts off and how it ends, the slot that
// is given back, the merge without a trial and the trial that stays in the list.
import { APPROVED, HUMAN, MAIN, NONE, RUN, accepting, as, backdate, plan, refused, reply, setUp, talking } from './helpers/gates.mjs';
import { answer, writeRow } from './helpers/answer.mjs';
import { ask } from './helpers/ask.mjs';
import { WORK, deadlyGit, ok, planText, refused as refusedCommand, startProject, until } from './helpers/e2e.mjs';
import { gitBehind, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SILENCE_DELAY, cleanEnv } from '../src/config.mjs';
import { etaText } from '../src/eta.mjs';
import { checkAccepted } from '../src/gates-about.mjs';
import { answer as receive } from '../src/gates-answer.mjs';
import { atCommit } from '../src/git.mjs';
import { told } from '../src/handover.mjs';
import { identity } from '../src/hold.mjs';
import { observedState } from '../src/observed.mjs';
import { prove } from '../src/pending.mjs';
import { openRegistry } from '../src/registry.mjs';
import { slotRuns } from '../src/slots.mjs';
import { showTrial, tryTrial } from '../src/trial.mjs';
import { landTrial, waitingTrial } from '../src/trials.mjs';

delete process.env.JORCH_SESSION; // some calls below are those of the human, whoever runs the tests
const CLI = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const WHAT = { run: ['true'], look: ['Open the page.'] };
const WORDS = 'je suis sur la tablette';

// The run S2 of `accepting`, its head shown and not tried. `moment`: what its go says of the trial.
function shown(t, moment = null) {
  const made = accepting(t);
  const { registry, fixture, root } = made;
  fixture('DELETE FROM trial');
  fixture("UPDATE gate SET trial = ? WHERE type = 'go'", moment);
  let files = 0;
  const show = (what = WHAT) => {
    const path = join(root, `trial-${++files}.json`);
    writeFileSync(path, JSON.stringify(what));
    return showTrial(registry, RUN, path);
  };
  const message = moment === 'none' ? null : show();
  const env = { JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1', ...APPROVED };
  return {
    ...made,
    show,
    message,
    env,
    trial: () => registry.get('SELECT * FROM trial ORDER BY id DESC'),
    trials: () => registry.all('SELECT state, merge IS NOT NULL AS merged FROM trial ORDER BY id').map((row) => Object.values(row).join(' ')),
    tried: (words = ['S2'], more = {}) => made.jorch(['try', ...words], { env: { ...APPROVED, ...more } }),
    status: async () => ok(await made.jorch(['status'], { env: APPROVED })).stdout,
    head: made.head,
    accepted: () => checkAccepted(registry, { session: 'S2', plan: 1, name: 'hello', repo: made.repo, revision: made.revision(), head: made.head }),
    // A go given to this plan now, with this moment.
    go: (more) => answer(registry, MAIN, reply(ask(registry, MAIN, 'go', 'p.md', more), 0, `go-${++files}`)),
    moved: () => made.notices(" WHERE kind = 'trial-moment'"),
    // What the landing of its head writes.
    land: (merge = 'abc') => seed(registry, (tx) => landTrial(tx, 'S2', made.head, merge)),
  };
}

const under = ({ questions: [{ question }] }) => question.slice(question.indexOf('\n') + 1);
const line = (question) => under(question).split('\n').find((it) => it.startsWith('Trial: '));

test('the question of a go says when the work is tried, and --trial changes it for that go alone, the text unchanged', async (t) => {
  for (const [value, said] of [['yes', 'you try it before the merge'], ['after', 'after the merge, when you want'], ['no', 'none']]) {
    const made = setUp(t, plan().replace('acceptance: no', `acceptance: ${value}`));
    assert.equal(line(ask(made.registry, MAIN, 'go', 'p.md')), `Trial: ${said}.`);
  }
  const made = setUp(t, plan().replace('acceptance: no', 'acceptance: yes'));
  const asked = (moment) => line(ask(made.registry, MAIN, 'go', 'p.md', { moment }));
  assert.equal(asked('after'), 'Trial: after the merge, when you want, instead of before the merge.');
  assert.equal(made.gate().trial, 'after');
  assert.equal(asked('none'), 'Trial: none, instead of before the merge.');
  assert.equal(asked('before'), 'Trial: you try it before the merge.');
  assert.match(under(ask(made.registry, MAIN, 'go', 'p.md')), new RegExp(`${NONE.split('\n')[0]}\\nTrial: you try it before the merge\\.$`));
  assert.equal(made.gate().trial, null);
  // A go given with a moment, then asked about again: what is replaced is that one.
  answer(made.registry, MAIN, reply(ask(made.registry, MAIN, 'go', 'p.md', { moment: 'after' }), 0));
  assert.equal(asked(undefined), 'Trial: you try it before the merge, instead of after the merge.');
  for (const words of [['p.md', '--trial', 'soon'], ['--type', 'talk', '--name', 'X', '--need', 'n', '--trial', 'before']]) {
    const { code, stderr } = await made.jorch(['gate', 'ask', 'go', ...words], { env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' } });
    assert.deepEqual([code, stderr.startsWith('usage: jorch gate ask go <plan file>')], [2, true], stderr);
  }
});

test('an announcement holds the moment that its go gives, differs by it alone, and a go by name never drops it', async (t) => {
  const made = talking(setUp(t, plan().replace('acceptance: no', 'acceptance: after')));
  const { registry, announce, say, type, gates } = made;
  const said = announce('p.md', { moment: 'before' });
  assert.match(said, /\nTrial: you try it before the merge, instead of after the merge\.\n/);
  assert.match(said, /which holds "G1", "hello", "Trial: you try it before the merge": /);
  announce('p.md', { moment: 'before' });
  assert.deepEqual(gates(), ['1 asked 0 '], 'the same one');
  announce('p.md', { moment: 'none' });
  assert.deepEqual(gates(), ['1 lapsed 0 ', '2 asked 0 ']);
  await assert.rejects(made.go('hello'), refused('not-last'), 'an open one has a moment of its own');
  say('G2 hello');
  type('yes');
  await assert.rejects(made.yes('G2', 'yes'), refused('not-shown'), 'announced without the line of the trial');
  say('G2 hello, Trial: none');
  type('yes');
  assert.match(await made.yes('G2', 'yes'), /^G2: go given to plan hello\.\n/);
  assert.equal(made.gate(2).trial, 'none');
  await assert.rejects(made.go('hello'), refused('not-last'), 'so has one in force');
  // Asked again after a handover, it keeps its moment.
  registry.write(HUMAN, 'observed', (tx) => tx.run("UPDATE gate SET state = 'lapsed' WHERE id = 2"));
  made.fixture("INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S3', 'M', ?, 'orchestrator', 'active', 1)", made.repo);
  const text = told(registry, { outgoing: 'S1', incoming: 'S3', note: 'n', at: Date.now(), lapsed: '[2]' });
  assert.match(text, /\n {2}announce it again at once: jorch gate ask go, as before, with --announce --trial none(\n|$)/);
  // The go of a brief is asked again by its command.
  made.fixture("UPDATE plan SET path = 'docs/briefs/hello.md'");
  const brief = told(registry, { outgoing: 'S1', incoming: 'S3', note: 'n', at: Date.now(), lapsed: '[2]' });
  assert.match(brief, /: jorch gate ask go [^\n]* --trial none(\n|$)/);
});

test('a go written again never drops in silence the moment that the go in force, or an earlier before, has given', async (t) => {
  const text = (value, id = 'hello') => plan('Say hello.', id).replace('acceptance: no', `acceptance: ${value}`);
  const held = (said) => /which holds [^\n]*?"Trial: ([^"]*)"/.exec(said)?.[1];
  const talk = (value) => talking(setUp(t, text(value)));
  const give = async (made, more) => {
    made.announce('p.md', more);
    const id = `G${made.registry.get('SELECT max(id) AS id FROM gate').id}`;
    made.say(`${id} hello, Trial: you try it before the merge, Trial: after the merge, Trial: none`);
    await new Promise((resolve) => setTimeout(resolve, 5));
    made.type('yes');
    await made.yes(id, 'yes');
  };

  // Announced, not given: the next one has to say what replaces the `before`.
  const announced = talk('after');
  announced.announce('p.md', { moment: 'before' });
  assert.equal(held(announced.announce()), 'after the merge');
  announced.say('G2 hello');
  announced.type('yes');
  await assert.rejects(announced.yes('G2', 'yes'), refused('not-shown'));
  announced.say('G2 hello, Trial: after the merge');
  announced.type('yes');
  assert.match(await announced.yes('G2', 'yes'), /^G2: go given/);
  // Withdrawn since, it is still held against a go by name.
  const named = talk('after');
  await give(named, { moment: 'before' });
  named.fixture("UPDATE plan SET state = 'no go'");
  await assert.rejects(named.go('hello'), (error) => error.code === 'not-last' && /its trial would come after the merge, not as before/.test(error.message));
  assert.deepEqual(named.gates().length, 1, 'nothing is left of the refused one');
  assert.equal(held(named.announce()), 'after the merge');
  assert.equal(held(named.announce('p.md', { moment: 'before' })), 'you try it before the merge');

  // The go in force has its moment from the former text of the plan.
  for (const [was, now, said] of [['yes', 'after', 'after the merge'], ['after', 'yes', 'you try it before the merge'], ['yes', 'no', 'none']]) {
    const made = talk(was);
    await give(made);
    assert.equal(held(made.announce()), undefined, `${was}: the same moment`);
    made.commit({ 'p.md': text(now).replace('Say hello.', 'Say hi.') });
    backdate(made.repo);
    assert.equal(held(made.announce()), said, `${was} then ${now}`);
    await assert.rejects(made.go('hello'), (error) => error.code === 'not-last' && /its trial would come/.test(error.message));
    made.fixture('UPDATE plan SET revision = ?', 'f'.repeat(40));
    assert.equal(held(made.announce()), said, 'a former text that cannot be read');
    made.fixture("UPDATE plan SET state = 'no go'");
    assert.equal(held(made.announce()), undefined, 'no go in force');
  }
  // Asked for `before`, and the text says so: nothing is replaced.
  const same = talk('yes');
  same.announce('p.md', { moment: 'before' });
  assert.equal(held(same.announce()), undefined);
  // A `before` asked for another plan holds nothing here.
  const two = talk('after');
  two.commit({ 'q.md': text('after', 'more') });
  backdate(two.repo);
  two.announce('q.md', { moment: 'before' });
  assert.equal(held(two.announce()), undefined);
});

test('a go to a run at work that changes the moment ends the putting off, or the trial, and tells the run', async (t) => {
  const made = shown(t);
  const { registry, trial } = made;
  const later = () => made.fixture("UPDATE trial SET later_at = 5, later = 'x' WHERE state = 'open'");
  later();
  made.go();
  assert.deepEqual([made.moved(), trial().later_at], [[], 5], 'the same moment changes nothing');
  made.go({ moment: 'after' });
  const [notice] = made.moved();
  assert.deepEqual([notice.recipient, notice.text], ['S2', `G${made.gate(3).id} changes the trial of plan hello: after the merge, no longer before the merge
Next: run jorch integrate: it waits for nobody. Refused no-trial, first write the trial: jorch trial --file <json>`]);
  assert.deepEqual([trial().state, trial().later_at, trial().later], ['open', null, null]);
  assert.equal(made.accepted(), undefined, 'its trial stands: it merges at once');
  made.go({ moment: 'before' });
  assert.match(made.moved().at(-1).text, /before the merge, no longer after the merge\nNext: show the trial /);
  assert.throws(made.accepted, refused('not-accepted'));
  later();
  made.go({ moment: 'none' });
  assert.match(made.moved().at(-1).text, /not at all, no longer before the merge\nNext: run jorch integrate: it waits for no trial$/);
  assert.equal(trial().state, 'dropped');
  assert.equal(made.accepted(), undefined);
  assert.equal(registry.all("SELECT * FROM notice WHERE kind = 'trial-moment'").length, 3);
});

// A try that is over, then the question of the run about it, open. The options: accept, not as it is, not tried yet.
function questioned(t) {
  const made = shown(t);
  made.fixture("UPDATE trial SET tried_at = 1, tried = '{\"code\":0}'");
  return { ...made, asked: made.ask() };
}
// An answer that the hook has received and that jorch has not judged yet; returns what judges it.
function received(made, choice) {
  const call = reply(made.asked, choice, 'toolu_late');
  receive(made.registry, RUN, call);
  return () => {
    const remove = writeRow(made.registry, 'S2', call);
    prove(made.registry);
    remove();
  };
}
const lastAcceptance = (made) => made.registry.get("SELECT * FROM gate WHERE type = 'acceptance' AND session = 'S2' ORDER BY id DESC");

test('a change of moment ends the question of the run that is not answered, and no other', (t) => {
  for (const moment of ['after', 'none']) {
    const made = questioned(t);
    const sql = `INSERT INTO gate (session, type, repo, target, question, options, state) VALUES (?, ?, ?, 'x', 'q', '[]', 'asked')`;
    for (const [session, type] of [['S1', 'acceptance'], ['S2', 'arbitration']]) made.fixture(sql, session, type, made.repo);
    const states = () => made.registry.all("SELECT session, type, state FROM gate WHERE type <> 'go' ORDER BY id").map((row) => Object.values(row).join(' '));
    made.go();
    assert.deepEqual(states(), ['S2 acceptance asked', 'S1 acceptance asked', 'S2 arbitration asked'], 'the same moment');
    made.go({ moment });
    assert.deepEqual(states(), ['S2 acceptance lapsed', 'S1 acceptance asked', 'S2 arbitration asked'], moment);
    assert.throws(() => answer(made.registry, RUN, reply(made.asked, 0, 'n')), refused('gate-over'), 'a yes gives no right');
    assert.deepEqual([lastAcceptance(made).state, lastAcceptance(made).answer], ['lapsed', null]);
  }
});

test('a wait answered before a go that moves the trial, and judged after it, puts nothing off', (t) => {
  for (const moment of ['after', 'none']) {
    const made = questioned(t);
    const judge = received(made, 2);
    made.go({ moment });
    assert.deepEqual([lastAcceptance(made).state, lastAcceptance(made).answer], ['asked', 'Not tried yet'], 'not judged yet, and kept');
    judge();
    assert.deepEqual([lastAcceptance(made).state, lastAcceptance(made).decision], ['decided', 'not-yet']);
    const { later_at: later, tried_at: tried, state } = made.trial();
    assert.deepEqual([later, tried, state], moment === 'after' ? [null, null, 'open'] : [null, 1, 'dropped'], moment);
    const [notice] = made.notices(" WHERE kind = 'gate-decided' AND recipient = 'S2'");
    assert.match(notice.text, /\nNext: nothing to do: a go given since has changed when this work is tried$/);
    assert.equal(made.registry.get("SELECT handled FROM notice WHERE kind = 'gate-decided' AND recipient = 'S2'").handled, 1);
    const { handled } = made.registry.get("SELECT handled FROM notice WHERE kind = 'trial-moment'");
    assert.equal(handled, 0, 'the go came after the answer: what it says stands');
    assert.equal(made.accepted(), undefined);
  }
});

// A wait that holds, answered after the go to a question that it has ended.
const waiting = (made, label = 'Not tried yet') => {
  const { id } = lastAcceptance(made);
  const why = `the human has answered "${label}" to G${id}`;
  return { why, next: 'tell the human that nothing is merged and that a new go of plan hello has it merged, then end your turn' };
};
const open = (made) => made.registry.all("SELECT kind, text FROM notice WHERE recipient = 'S2' AND handled = 0 ORDER BY id");

test('"Not tried yet" answered after a go that moves the trial holds the merge back until another go, and the run is told', (t) => {
  for (const moment of ['after', 'none']) {
    const made = questioned(t);
    made.go({ moment });
    // What another run, or another question of this one, has recorded since is neither a newer question about its merge, nor
    // what this answer ends.
    const sql = `INSERT INTO gate (session, type, repo, target, question, options, state) VALUES (?, ?, ?, 'x', 'q', '[]', 'asked')`;
    for (const [session, type] of [['S1', 'acceptance'], ['S2', 'arbitration']]) made.fixture(sql, session, type, made.repo);
    const notice = "INSERT INTO notice (at, recipient, kind, object, text) VALUES (1, ?, ?, 'x', 'x')";
    for (const [session, kind] of [['S1', 'trial-moment'], ['S2', 'context']]) made.fixture(notice, session, kind);
    answer(made.registry, RUN, reply(made.asked, 2, 'n'));
    const others = made.registry.all("SELECT handled FROM notice WHERE object = 'x' ORDER BY id");
    assert.deepEqual(others.map(({ handled }) => handled), [0, 0]);
    made.fixture("DELETE FROM notice WHERE object = 'x'");
    const { why, next } = waiting(made);
    const [decided, ...more] = open(made);
    assert.deepEqual([decided.kind, more], ['gate-decided', []], 'what the go said is over');
    assert.ok(decided.text.endsWith(`\nNext: do not integrate this commit: ${next}`), decided.text);
    const message = `${why} about this very commit, ${made.head.slice(0, 12)}: ${next}`;
    assert.throws(made.accepted, (error) => error.code === 'not-accepted' && error.message === message);
    // The same moment given again: the run is told, once.
    made.go({ moment });
    const told = `G${made.gate(made.registry.get("SELECT max(id) AS id FROM gate").id).id} gives the go of plan hello again: \
what the human had answered holds its merge back no more`;
    assert.ok(open(made).at(-1).text.startsWith(`${told}\nNext: run jorch integrate`), open(made).at(-1).text);
    assert.deepEqual(open(made).map(({ kind }) => kind), ['trial-moment']);
    assert.equal(made.accepted(), undefined);
    const count = made.moved().length;
    made.go({ moment });
    assert.equal(made.moved().length, count);
  }
});

// A go received and not judged yet, then this answer of the run: returns what judges the go.
function between(made, moment, choice) {
  const go = reply(ask(made.registry, MAIN, 'go', 'p.md', { moment }), 0, 'toolu_go');
  receive(made.registry, MAIN, go);
  answer(made.registry, RUN, reply(made.asked, choice, 'n'));
  return () => {
    const remove = writeRow(made.registry, 'S1', go);
    prove(made.registry);
    remove();
  };
}

test('a yes given after a go, and judged before it, holds nothing back under its new moment', (t) => {
  const made = questioned(t);
  between(made, 'after', 0)();
  assert.match(made.moved()[0].text, /\nNext: run jorch integrate: it waits for nobody/);
  assert.equal(made.accepted(), undefined);
});

test('a go given before a wait, and judged after it, does not end it', (t) => {
  const made = questioned(t);
  made.go({ moment: 'after' });
  between(made, 'after', 2)();
  assert.equal(made.gate(made.registry.get("SELECT max(id) AS id FROM gate").id).decision, 'go');
  assert.equal(made.moved().length, 1, 'only the change of moment');
  assert.deepEqual(open(made).map(({ kind }) => kind), ['gate-decided']);
  assert.throws(made.accepted, refused('not-accepted'));
});

test('an answer to a question ended otherwise than by the moment alone, or replaced since, still counts for nothing', (t) => {
  const over = (made, asked, code = 'gate-over') => {
    assert.throws(() => answer(made.registry, RUN, reply(asked, 1, 'n')), refused(code));
    assert.equal(made.registry.get('SELECT answer FROM gate WHERE id = ?', Number(asked.questions[0].header.slice(1))).answer, null);
  };
  const ended = questioned(t);
  ended.fixture("UPDATE gate SET state = 'lapsed' WHERE type = 'acceptance'");
  over(ended, ended.asked);
  const rewritten = questioned(t);
  rewritten.go({ moment: 'after' });
  rewritten.commit({ 'p.md': plan('Say something else.').replace('acceptance: no', 'acceptance: yes') });
  over(rewritten, rewritten.asked, 'revision-changed');
  const replaced = questioned(t);
  replaced.go({ moment: 'after' });
  replaced.go({ moment: 'before' });
  replaced.ask();
  over(replaced, replaced.asked);
  // Nor to another question than the one of a merge, whatever its row holds.
  const closure = questioned(t);
  closure.go({ moment: 'after' });
  closure.fixture("UPDATE gate SET type = 'closure' WHERE type = 'acceptance'");
  over(closure, closure.asked);
});

test('a hook that answers a question ended by a change of moment is not counted, and nothing is asked again', (t) => {
  const made = questioned(t);
  made.go({ moment: 'none' });
  answer(made.registry, RUN, reply(made.asked, 1, 'n'), 'hook');
  const { state, answer: chosen } = lastAcceptance(made);
  assert.deepEqual([state, chosen], ['lapsed', null]);
  const [, notice] = open(made);
  assert.ok(notice.text.endsWith('\nNext: tell the human to remove the hook that answers AskUserQuestion'), notice.text);
  assert.equal(made.accepted(), undefined);
});

const TRIED = 'je l\'ai essayé';

test('answered after a go that moves the trial, "Not as it is" or "Keep it waiting" merges nothing, and each has its way out', async (t) => {
  for (const moment of ['after', 'none']) {
    for (const answered of ['Not as it is', 'Keep it waiting']) {
      const project = await startProject(t, { 'p.md': planText('hello', { acceptance: 'yes' }) });
      const { S, H, O, git } = project;
      await project.launch();
      const head = await project.ready(WORK);
      const trunk = git('rev-parse', 'dev');
      const file = project.text(JSON.stringify(WHAT));
      const ask = async (words, ...more) => {
        ok(await S.jorch('trial', '--file', file));
        await S.type(words);
        return JSON.parse(ok(await S.jorch('gate', 'ask', 'acceptance', ...more, '--words', words)).stdout);
      };
      const wait = answered === 'Keep it waiting';
      const asked = wait ? await ask(`plus tard, ${WORDS}`, '--later') : await ask(TRIED);
      await project.gate(O, 'Give the go (Recommended)', 'go', 'p.md', '--trial', moment);
      await S.answer(asked, answered);
      ok(await H('gate', 'list'));
      const what = `${moment}, ${answered}`;
      // Read before the run acts, and checked once the trunk is: the merge itself is what matters first.
      const todo = (await project.rows('notice')).filter(({ recipient, handled }) => recipient === 'S2' && !handled);
      refusedCommand(await project.integrate(), 'not-accepted', new RegExp(`"${answered}" to G\\d+ about this very commit`));
      assert.equal(git('rev-parse', 'dev'), trunk, what);
      assert.deepEqual(todo.map(({ kind }) => kind), ['gate-decided'], what);
      assert.match(todo[0].text, /\nNext: (do not integrate this commit: tell the human|have it corrected)/, what);
      // The way out of a wait is the go given again; of a no, the same commit tried and accepted under a go for before.
      if (wait) await project.gate(O, 'Give the go (Recommended)', 'go', 'p.md', '--trial', moment);
      else {
        await project.gate(O, 'Give the go (Recommended)', 'go', 'p.md', '--trial', 'before');
        await S.answer(await ask(TRIED), 'Accept it');
        ok(await H('gate', 'list'));
      }
      ok(await project.integrate());
      assert.equal(git('rev-parse', 'dev^2'), head, what);
    }
  }
});

const AFTER = 'have it corrected, checked and reviewed, then jorch trial and jorch integrate';
const NO_TRIAL = 'have it corrected, checked and reviewed, then jorch integrate';

test('no change of moment merges a commit that the human has answered "Not as it is" to, and the run is told', (t) => {
  const made = questioned(t);
  answer(made.registry, RUN, reply(made.asked, 1, 'n'));
  const { id } = lastAcceptance(made);
  const no = (correct) => (error) => error.code === 'not-accepted'
    && error.message === `the human has answered "Not as it is" to G${id} about this very commit, ${made.head.slice(0, 12)}: ${correct}`;
  const told = (correct) => `\nNext: the human has answered "Not as it is" to G${id} about this commit: do not integrate it, ${correct}`;
  assert.throws(made.accepted, (error) => error.code === 'not-accepted' && /needs the yes of the human/.test(error.message));
  made.go({ moment: 'after' });
  assert.ok(made.moved().at(-1).text.endsWith(told(AFTER)), made.moved().at(-1).text);
  assert.throws(made.accepted, no(AFTER));
  made.show(); // the same file again: a new trial of the same commit
  assert.equal(made.trial().state, 'open');
  assert.throws(made.accepted, no(AFTER));
  made.go({ moment: 'none' });
  assert.ok(made.moved().at(-1).text.endsWith(told(NO_TRIAL)), made.moved().at(-1).text);
  assert.throws(made.accepted, no(NO_TRIAL));
  // A question that has no answer takes nothing back.
  const sql = `INSERT INTO gate (session, type, repo, plan, revision, target, subject, question, options, state, answer)
    VALUES ('S2', ?, ?, ?, ?, 'hello', ?, 'q', ?, ?, ?)`;
  const row = (type, plan, subject, act, state, label) => made.fixture(sql, type, made.repo, plan, made.revision(), subject,
    JSON.stringify([['the label', act, '']]), state, label);
  row('acceptance', 1, made.head, 'accept', 'lapsed', null);
  assert.throws(made.accepted, no(NO_TRIAL));
  made.go({ moment: 'before' });
  assert.match(made.moved().at(-1).text, /\nNext: show the trial /);
  // What is about another commit or plan, or is no acceptance, neither refuses nor takes the refusal back.
  made.go({ moment: 'after' });
  row('arbitration', 1, made.head, 'other', 'decided', 'the label');
  row('acceptance', 1, 'f'.repeat(40), 'accept', 'decided', 'the label');
  row('acceptance', null, made.head, 'accept', 'decided', 'the label');
  assert.throws(made.accepted, no(AFTER));
  // A yes given since to this commit does.
  row('acceptance', 1, made.head, 'accept', 'decided', 'the label');
  assert.equal(made.accepted(), undefined);
  for (const [type, plan, subject] of [['arbitration', 1, made.head], ['acceptance', 1, 'f'.repeat(40)], ['acceptance', null, made.head]]) {
    row(type, plan, subject, null, 'decided', 'the label');
    assert.equal(made.accepted(), undefined, `${type} ${plan} ${subject}`);
  }
});

test('"Not as it is" answered before the go, and judged after it, says how to correct under the new moment', (t) => {
  for (const [moment, correct] of [['after', AFTER], ['none', NO_TRIAL]]) {
    const made = questioned(t);
    const judge = received(made, 1);
    made.go({ moment });
    assert.throws(made.accepted, refused('not-accepted'), 'before it is judged');
    judge();
    const [notice] = made.notices(" WHERE kind = 'gate-decided' AND recipient = 'S2'");
    assert.ok(notice.text.endsWith(`\nNext: ${correct}`), notice.text);
    assert.throws(made.accepted, refused('not-accepted'), moment);
  }
});

test('--later never says that a work waits when the trial of its new commit comes after the merge', async (t) => {
  const made = shown(t, 'after');
  made.land('first');
  const head = made.work('2\n');
  made.fixture('UPDATE task SET checked_commit = ?', head);
  made.show({ ...WHAT, note: 'again' });
  refusedCommand(await made.tried(['S2', '--later', 'attends']), 'no-trial',
    /the trial of S2 \(plan hello\) comes after the merge: the merge does not wait for it, so nothing is put off/);
  assert.deepEqual([made.trial().later_at, made.trial().later], [null, null]);
  // Before the merge again, the new commit can be put off, whatever was merged before.
  made.fixture("UPDATE gate SET trial = 'before' WHERE type = 'go'");
  assert.match(ok(await made.tried(['S2', '--later'])).stdout, /Its work waits/);
});

test('the evidence says at the landing whether somebody has tried the commit, whatever it was when the tests began', async (t) => {
  for (const [tried, during, untried] of [[false, 'try', undefined], [true, 'show', true]]) {
    const project = await startProject(t, { 'p.md': planText('hello', { acceptance: 'yes' }) });
    const { S, H } = project;
    await project.launch();
    await project.ready();
    const file = project.text(JSON.stringify({ run: ['sh', '-c', 'exit 1'], look: ['Look.'] }));
    ok(await S.jorch('trial', '--file', file));
    await S.type(`${WORDS}, fusionne`);
    await S.answer(JSON.parse(ok(await S.jorch('gate', 'ask', 'acceptance', '--later', '--words', WORDS)).stdout), 'Merge it, I try it later');
    ok(await H('gate', 'list'));
    if (tried) ok(await H('try', 'S2'));
    // As the tests of the merge run: the human tries it, or the run shows again the trial that ended badly.
    const env = during === 'try' ? 'JORCH_SESSION=' : 'JORCH_SESSION=S2 JORCH_ATTEMPT=1';
    const words = during === 'try' ? 'try S2' : `trial --file '${file}'`;
    const shim = `case "$*" in *"worktree add"*checkouts*) JORCH_STATE_DIR='${project.state}' ${env} '${process.execPath}' '${CLI}' ${words} >/dev/null;; esac`;
    const S2 = project.as({ JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' });
    ok(await S2('integrate', '--review', project.out('review.md'), gitBehind(t, shim)));
    assert.equal((await project.rows('trial'))[0].tried_at === null, untried === true, during);
    const done = (await project.rows('integration')).find(({ state }) => state === 'integrated');
    assert.equal(JSON.parse(done.evidence).untried, untried, during);
  }
});

test('tried after the merge: the run writes the trial and waits for nobody, who cannot try it yet', async (t) => {
  const made = shown(t, 'after');
  const { registry, ask: asking } = made;
  assert.equal(made.message, `To try after the merge, when you want, S2 (hello):

    jorch try S2

- Open the page.
It runs: true`);
  assert.throws(() => asking(), (error) => error.code === 'no-acceptance' && /has its trial after the merge/.test(error.message));
  assert.equal(made.accepted(), undefined);
  assert.equal(registry.get("SELECT object FROM event WHERE act = 'trial'").object, null, 'jorch eta counts no wait from it');
  assert.equal(waitingTrial(registry, 'S2'), undefined);
  assert.equal(observedState(registry, { address: 'S2', state: 'active', holder: null, process: identity() }), null);
  const status = await made.status();
  assert.doesNotMatch(status, /to try|jorch try/);
  assert.deepEqual(JSON.parse(ok(await made.jorch(['status', '--json'], { env: APPROVED })).stdout).trials, []);
  assert.equal(ok(await made.tried([])).stdout, 'no trial waits\n');
  refusedCommand(await made.tried(), 'no-trial', /the trial of S2 comes after the merge: try it once S2 has merged/);
  made.fixture('DELETE FROM trial');
  assert.throws(made.accepted, (error) => error.code === 'no-trial'
    && error.message.includes(`none is written for ${made.head.slice(0, 12)}: jorch trial --file <json>, then jorch integrate`));
});

test('the landing leaves the trial in the list, and the one of a second merge takes its place', async (t) => {
  const made = shown(t, 'after');
  const { registry, work, trial } = made;
  made.land('first');
  const { commit, at } = JSON.parse(trial().merge);
  assert.deepEqual([commit, at > 0, trial().state], ['first', true, 'open']);
  made.land('again');
  assert.deepEqual([made.trials(), JSON.parse(trial().merge).commit], [['open 1'], 'first'], 'written once');
  made.fixture("UPDATE plan SET state = 'done'");
  made.fixture('UPDATE run SET live = 0');
  const listed = `to try when you want: jorch try S2 (hello), merged on ${new Date(at).toISOString()}, not tried`;
  assert.ok((await made.status()).includes(`\n${listed}`), 'it counts whatever becomes of the run and its plan');
  assert.equal(ok(await made.tried([])).stdout, `${listed}\n`);
  // A second merge of this run.
  made.fixture("UPDATE plan SET state = 'running'");
  made.fixture('UPDATE run SET live = 1');
  const head = work('2\n');
  made.fixture('UPDATE task SET checked_commit = ?', head); // `check` of the fixture drops every open trial
  made.show({ ...WHAT, note: 'again' });
  assert.deepEqual(made.trials(), ['open 1', 'open 0'], 'jorch trial never replaces a merged one');
  seed(registry, (tx) => landTrial(tx, 'S2', head, 'second'));
  assert.deepEqual(made.trials(), ['dropped 1', 'open 1']);
});

test('a trial that has been accepted is not written as merged, and takes the place of none', (t) => {
  const made = shown(t, 'after');
  made.fixture("UPDATE trial SET state = 'good'");
  made.land();
  assert.deepEqual(made.trials(), ['good 0']);
});

test('a put-off trial is neither asked about once tried, nor put off still once accepted', async (t) => {
  const made = shown(t);
  ok(await made.tried(['S2', '--later']));
  made.fixture("UPDATE trial SET later = 'x', tried_at = 1, tried = '{\"code\":0}'");
  assert.throws(() => made.ask(RUN, { later: true, words: 'x' }), refused('already-tried'));
  answer(made.registry, RUN, reply(made.ask(), 0, 'n'));
  ok(await made.jorch(['gate', 'list'], { env: made.env }));
  assert.deepEqual([made.trial().state, made.trial().later_at, made.trial().later], ['good', null, null]);
});

test('a trial accepted before its merge is not left in the list by the landing', (t) => {
  const made = shown(t);
  made.fixture("UPDATE trial SET tried_at = 1, tried = '{\"code\":0}'");
  made.ask();
  made.fixture("UPDATE gate SET state = 'decided', decision = 'accept', decided_at = ? WHERE type = 'acceptance'", Date.now() + 1000);
  made.fixture("UPDATE trial SET state = 'open'"); // shown again since the yes
  made.land();
  assert.deepEqual(made.trials(), ['open 0']);
});

test('jorch try --later puts a trial off with its reason, runs nothing, and the run waits for nobody', async (t) => {
  const made = shown(t);
  const { registry, trial } = made;
  const { code, stdout, stderr } = await made.tried(['S2', '--later', WORDS]);
  assert.equal(code, 0, stderr);
  assert.equal(stdout, `the trial of S2 (plan hello) is put off. Its work waits, without being merged. To merge it without a trial, tell S2 so in its window\n`);
  assert.deepEqual([trial().later, trial().later_at > 0, trial().tried_at], [WORDS, true, null]);
  assert.equal(waitingTrial(registry, 'S2'), undefined);
  assert.deepEqual(made.notices(" WHERE recipient = 'S2'"), [], 'the run is not woken');
  const status = await made.status();
  assert.doesNotMatch(status, /waits for you, S2/);
  assert.ok(status.includes(`\nto try when you want: jorch try S2 (hello), not merged, put off on ${new Date(trial().later_at).toISOString()}: "${WORDS}"`), status);
  const [row] = JSON.parse(ok(await made.jorch(['status', '--json'], { env: APPROVED })).stdout).trials;
  assert.deepEqual([row.putOff, row.why, row.merge], [true, WORDS, null]);
  refusedCommand(await made.tried(['S2', '--later'], { JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' }), 'human-only');
  // Without a reason, then tried: nothing is put off any more, and a tried one cannot be.
  ok(await made.tried(['S2', '--later']));
  assert.equal(trial().later, null);
  ok(await made.tried());
  assert.deepEqual([trial().later_at, trial().tried], [null, '{"code":0}']);
  refusedCommand(await made.tried(['S2', '--later']), 'already-tried');
  assert.equal((await made.tried(['--later'])).code, 2);
  assert.equal((await made.tried(['S2', 'why'])).code, 2);
});

test('put off, a run holds no slot once nothing works there', async (t) => {
  const made = shown(t);
  const { registry, fixture } = made;
  const holds = (values) => {
    const row = { process: null, turn: 0, background: '[]', ...values };
    fixture("UPDATE session SET process = ?, turn = ?, background = ? WHERE address = 'S2'", row.process, row.turn, row.background);
    return slotRuns(registry).map(({ session }) => session);
  };
  assert.deepEqual(holds({}), ['S2'], 'its trial is not put off');
  ok(await made.tried(['S2', '--later']));
  const alive = identity();
  assert.deepEqual(holds({ turn: 1 }), [], 'its harness is gone');
  assert.deepEqual(holds({ process: alive, turn: 1 }), ['S2'], 'in a turn');
  assert.deepEqual(holds({ process: alive }), [], 'its turn is over');
  assert.deepEqual(holds({ process: alive, background: null }), [], 'nothing is told of its background');
  assert.deepEqual(holds({ process: alive, background: '[{}]' }), ['S2'], 'a task in the background');
  made.fixture("UPDATE gate SET trial = 'after' WHERE type = 'go'");
  assert.deepEqual(holds({}), ['S2'], 'moved after the merge, its work waits for nobody');
  made.fixture("UPDATE gate SET trial = NULL WHERE type = 'go'");
  made.land();
  assert.deepEqual(holds({}), ['S2'], 'merged, it holds its slot');
});

test('"Not tried yet" opens an ended trial again and puts it off, and the run is told no more of its former try', async (t) => {
  const made = shown(t);
  const { registry, fixture, trial } = made;
  ok(await made.tried());
  const asked = made.ask();
  // Tried again while the question shows: its notice is answered with it.
  ok(await made.tried());
  assert.deepEqual(registry.all("SELECT handled FROM notice WHERE kind = 'tried' AND handled = 0").length, 1);
  fixture("UPDATE trial SET state = 'bad', later = 'x', ended_at = 1");
  answer(registry, RUN, reply(asked, 2, 'n'));
  seed(registry, (tx) => void tx);
  ok(await made.jorch(['gate', 'list'], { env: made.env }));
  const { state, ended_at: ended, tried_at: at, later, later_at: since } = trial();
  assert.deepEqual([state, ended, at, later, since > 0], ['open', null, null, null, true]);
  assert.deepEqual(registry.all("SELECT handled FROM notice WHERE kind = 'tried' AND handled = 0"), []);
});

test('the same file shown again waits again after a try that ended badly, and not after a fine one', async (t) => {
  const made = shown(t);
  const { registry, trial } = made;
  const after = (tried) => {
    made.fixture('UPDATE trial SET tried_at = 1, tried = ?, at = 1', tried);
    made.show();
    return [trial().tried_at === null, trial().at > 1];
  };
  for (const fine of ['{"code":0}', '{"signal":"SIGINT","interrupted":true}', '{"words":"ok"}']) assert.deepEqual(after(fine), [false, false], fine);
  for (const red of ['{"code":1}', '{"signal":"SIGSEGV"}']) assert.deepEqual(after(red), [true, true], red);
  assert.equal(registry.all('SELECT * FROM trial').length, 1);
  // Shown again while put off, it stays put off, and no event says that it waits.
  made.fixture('UPDATE trial SET later_at = 5');
  made.show();
  assert.equal(trial().later_at, 5);
  assert.equal(registry.get("SELECT object FROM event WHERE act = 'trial' ORDER BY id DESC").object, null);
});

test('a run does not wait for its trial while a turn that words of the human have started runs', (t) => {
  const made = shown(t);
  const { registry, fixture, trial } = made;
  const waits = () => waitingTrial(registry, 'S2') !== undefined;
  fixture("UPDATE session SET turn = 1 WHERE address = 'S2'");
  const prompt = (at, detail) => fixture("INSERT INTO event (at, actor, act, object, detail) VALUES (?, 'S2', 'UserPromptSubmit', 'S2', ?)", at, detail);
  prompt(trial().at - 1, '{"typed":true}');
  prompt(trial().at + 1, null);
  assert.ok(waits(), 'words of before, and a prompt that nobody typed');
  prompt(trial().at + 2, '{"typed":true}');
  assert.ok(!waits());
  fixture("UPDATE session SET turn = 0 WHERE address = 'S2'");
  assert.ok(waits(), 'its turn over, it waits again');
});

test('jorch eta dates the wait for a trial from the trial, and names a run whose trial is put off', async (t) => {
  const made = shown(t);
  const { registry, fixture, trial } = made;
  const now = Date.now();
  const at = now - 90_000_000;
  fixture("UPDATE session SET process = ?, turn = 0, background = '[]' WHERE address = 'S2'", identity());
  fixture('UPDATE trial SET at = ?', at);
  const row = () => etaText(registry, now).split('\n').find((it) => it.startsWith('| S2 ')).split('|').map((cell) => cell.trim());
  const clock = new Date(at).toTimeString().slice(0, 5);
  assert.match(row()[2], new RegExp(`${clock}$`));
  assert.equal(row()[4], 'waits for you: a trial');
  ok(await made.tried(['S2', '--later']));
  assert.ok(trial().later_at);
  assert.equal(row()[4], 'its trial is put off');
  assert.equal(row()[3], 'no estimate');
});

test('jorch status survives a trial that ends between two of its reads', async (t) => {
  const made = shown(t);
  made.fixture("UPDATE session SET process = ? WHERE address = 'S2'", identity());
  const count = join(made.root, 'count');
  // The n-th read of the head of the worktree, and those after it, see another commit.
  for (let from = 1; from <= 8; from++) {
    writeFileSync(count, '');
    const env = gitBehind(t, `case "$*" in *worktrees/S2*HEAD^{commit}*) echo >> '${count}'
      [ $(wc -l < '${count}') -ge ${from} ] && { echo 0123456789012345678901234567890123456789; exit 0; };; esac`);
    const { code, stderr } = await made.jorch(['status'], { env: { ...APPROVED, ...env } });
    assert.equal(code, 0, `from read ${from}: ${stderr}`);
  }
});

test('before the merge, jorch try refuses what would no longer merge, ends the putting off, and tells the run', async (t) => {
  const made = shown(t);
  const { registry, trial, commit } = made;
  ok(await made.tried(['S2', '--later', WORDS]));
  commit({ 'work.txt': 'theirs\n' });
  refusedCommand(await made.tried(), 'merge-conflict');
  assert.deepEqual([trial().later_at, trial().later, trial().tried_at], [null, null, null]);
  const [notice] = made.notices(" WHERE kind = 'tried'");
  assert.equal(notice.recipient, 'S2');
  assert.match(notice.text, /^the human cannot try S2 \(plan hello\): .+\nNext: bring your branch up to date with the trunk, have it checked and reviewed, then show the trial again: jorch trial$/s);
  assert.equal(registry.all("SELECT * FROM event WHERE act = 'put-off-over'").length, 1);
});

// An answer about the head of `shown`, as the registry keeps it: judged with `act`, or with `judged` false not judged yet.
function answered(made, act, { judged = true } = {}) {
  const sql = `INSERT INTO gate (session, type, repo, plan, revision, target, subject, question, options, state, answer, decision,
    decided_at) VALUES ('S2', 'acceptance', ?, 1, ?, 'hello', ?, 'q', ?, ?, 'the label', ?, ?)`;
  made.fixture(sql, made.repo, made.revision(), made.head, JSON.stringify([['other', null, ''], ['the label', act, '']]),
    judged ? 'decided' : 'asked', judged ? act : null, Date.now() + 1);
  return () => made.registry.get('SELECT state, decision FROM gate ORDER BY id DESC');
}

test('jorch try --later takes back a yes to merge the commit, judged or not, and no other answer', async (t) => {
  for (const act of ['accept', 'merge-untried']) {
    const made = shown(t);
    const gate = answered(made, act);
    made.fixture("INSERT INTO notice (recipient, kind, object, text) VALUES ('S2', 'gate-decided', ?, 'x')",
      `G${made.registry.get('SELECT max(id) AS id FROM gate').id}`);
    assert.match(made.accepted(), /^G\d+$/);
    const { stdout } = ok(await made.tried(['S2', '--later']));
    assert.match(stdout, /without being merged\. Your yes to merge it \(G\d+\) is taken back\. To merge it without a trial,/, act);
    assert.deepEqual({ ...gate() }, { state: 'decided', decision: null });
    assert.throws(made.accepted, (error) => error.code === 'not-accepted'
      && /the label\. The human has put its trial off since: end your turn\)/.test(error.message), act);
    assert.deepEqual(made.registry.all("SELECT handled FROM notice WHERE kind = 'gate-decided'").map((row) => row.handled), [1]);
    // Tried since, the former yes does not come back.
    ok(await made.tried());
    assert.throws(made.accepted, refused('not-accepted'), act);
  }
  const made = shown(t);
  const gate = answered(made, 'merge-untried', { judged: false });
  assert.match(ok(await made.tried(['S2', '--later'])).stdout, /is taken back/);
  assert.equal(gate().state, 'lapsed');
  for (const [act, judged] of [[null, true], ['not-yet', true], [null, false], ['not-yet', false]]) {
    const other = shown(t);
    const kept = answered(other, act, { judged });
    const former = kept();
    assert.doesNotMatch(ok(await other.tried(['S2', '--later'])).stdout, /taken back/);
    assert.deepEqual(kept(), former, `${act} ${judged}`);
  }
});

test('jorch try --later never says that a work waits when its merge is on the trunk, or git cannot tell', async (t) => {
  const made = shown(t);
  const { fixture, git, head } = made;
  const insert = (merge, { session = 'S2', of = head, state = 'prepared' } = {}) => {
    fixture('DELETE FROM integration');
    fixture('INSERT INTO integration (session, state, head, "merge") VALUES (?, ?, ?, ?)', session, state, of, merge);
  };
  const tip = git('rev-parse', 'dev');
  insert(tip);
  refusedCommand(await made.tried(['S2', '--later']), 'already-merged', /the work of S2 is on dev already: nothing waits/);
  insert(tip, { state: 'integrated' });
  refusedCommand(await made.tried(['S2', '--later']), 'already-merged');
  insert(tip);
  const broken = gitBehind(t, 'case "$*" in *--is-ancestor*) exit 128;; esac');
  refusedCommand(await made.tried(['S2', '--later'], broken), 'unknown', /git cannot tell whether the work of S2 is on dev: nothing is put off/);
  assert.equal(made.trial().later_at, null);
  // Not on the trunk, not written, of another commit, or of another session: the work does wait.
  for (const [merge, more] of [[head, {}], [null, {}], [tip, { of: tip }], [tip, { session: 'S1' }]]) {
    insert(merge, more);
    assert.match(ok(await made.tried(['S2', '--later'])).stdout, /Its work waits/, `${merge} ${JSON.stringify(more)}`);
  }
  // Its head is on the trunk, but not by the recorded merge.
  insert('f'.repeat(40));
  git('update-ref', 'refs/heads/dev', head);
  refusedCommand(await made.tried(['S2', '--later']), 'already-merged');
});

test('a landing that is under way when the trial is put off merges nothing', async (t) => {
  const project = await startProject(t, { 'p.md': planText('hello', { acceptance: 'yes' }) });
  const { S, H, git } = project;
  await project.launch();
  await project.ready();
  ok(await S.jorch('trial', '--file', project.text(JSON.stringify(WHAT))));
  await S.type(`${WORDS}, fusionne`);
  await S.answer(JSON.parse(ok(await S.jorch('gate', 'ask', 'acceptance', '--later', '--words', WORDS)).stdout), 'Merge it, I try it later');
  ok(await H('gate', 'list'));
  const tip = git('rev-parse', 'dev');
  // The human puts it off between the preparation of the merge and its landing: as the tests of the merge run.
  const later = `case "$*" in *"worktree add"*checkouts*) JORCH_STATE_DIR='${project.state}' JORCH_SESSION= '${process.execPath}' '${CLI}' try S2 --later non >/dev/null;; esac`;
  const S2 = project.as({ JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' });
  refusedCommand(await S2('integrate', '--review', project.out('review.md'), gitBehind(t, later)), 'not-accepted', /put its trial off since/);
  assert.equal(git('rev-parse', 'dev'), tip);
  assert.equal((await project.rows('trial'))[0].later, 'non');
});

// A trial of `shown`, merged: a command that writes what it sees, and a `prepare` of the trunk.
function merged(t, command) {
  const made = shown(t, 'after');
  const { root, commit, fixture } = made;
  const project = JSON.parse(made.git('show', 'dev:jorch.json'));
  commit({ 'jorch.json': JSON.stringify({ ...project, prepare: ['node', '-e', "require('fs').writeFileSync('prepared', '')"] }) });
  const seen = join(root, 'seen.json');
  const probe = join(root, 'probe.mjs');
  writeFileSync(probe, command ?? `import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const { JORCH_STATE_DIR: state, JORCH_SESSION } = process.env;
const beside = dirname(state) === dirname(process.cwd());
writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ cwd: process.cwd(), head, prepared: existsSync('prepared'), held: readdirSync(state), beside, session: JORCH_SESSION ?? null }));
`);
  fixture('UPDATE trial SET what = ?', JSON.stringify({ run: [process.execPath, probe], look: ['Look.'] }));
  made.land();
  fixture("UPDATE plan SET state = 'done'");
  fixture('UPDATE run SET live = 0');
  return { ...made, seen };
}

test('after the merge, jorch try plays the command on the tip of the trunk, in a prepared checkout that it removes', async (t) => {
  const made = merged(t);
  made.commit({ 'another.txt': 'landed since\n' });
  const tip = made.git('rev-parse', 'dev');
  const { code, stdout, stderr } = await made.tried();
  assert.equal(code, 0, stderr);
  assert.match(stdout, new RegExp(`\\(on dev at ${tip.slice(0, 12)}\\)\\n`));
  assert.match(stdout, /\nexit code 0\. Kept in the list: to end it, jorch try S2 again in a terminal, or tell the orchestrator\n$/);
  const { cwd, ...seen } = JSON.parse(readFileSync(made.seen, 'utf8'));
  assert.deepEqual(seen, { head: tip, prepared: true, held: [], beside: true, session: null });
  assert.equal(existsSync(cwd), false);
  assert.deepEqual(readdirSync(join(made.state, 'checkouts')), []);
  assert.deepEqual([made.trial().state, made.trial().tried], ['open', '{"code":0}']);
  assert.match(await made.status(), /, merged on \S+, tried\n|, merged on \S+, tried$/m);
  assert.deepEqual(made.notices(" WHERE kind = 'tried'"), [], 'nobody is told');
  refusedCommand(await made.tried(['S2', '--later']), 'already-merged');
});

test('after Ctrl+C, the checkout of a merged trial is removed too', async (t) => {
  const made = merged(t, "console.log('listening');\nsetInterval(() => {}, 1000);\n");
  const env = cleanEnv({ JORCH_STATE_DIR: made.state, ...APPROVED });
  const child = spawn(process.execPath, [CLI, 'try', 'S2'], { env, detached: true });
  t.after(() => child.exitCode === null && child.signalCode === null && process.kill(-child.pid, 'SIGKILL'));
  let out = '';
  child.stdout.on('data', (text) => (out += text));
  const over = new Promise((resolve) => child.on('close', resolve));
  await until('the server', () => out.includes('listening'));
  process.kill(-child.pid, 'SIGINT');
  assert.equal(await over, 0, out);
  assert.deepEqual(readdirSync(join(made.state, 'checkouts')), []);
  assert.equal(made.trial().tried, '{"signal":"SIGINT","interrupted":true}');
});

test('Ctrl+C while the checkout of a merged trial is prepared stops prepare and removes it, and nothing is tried', async (t) => {
  const made = merged(t);
  const pid = join(made.root, 'pid');
  // It goes on unless it is stopped: the state folder of its checkout stays in its environment.
  const slow = `require('fs').writeFileSync(${JSON.stringify(pid)}, String(process.pid)); setInterval(() => {}, 1000)`;
  const project = JSON.parse(made.git('show', 'dev:jorch.json'));
  made.commit({ 'jorch.json': JSON.stringify({ ...project, prepare: [process.execPath, '-e', slow] }) });
  const env = cleanEnv({ JORCH_STATE_DIR: made.state, ...APPROVED });
  const child = spawn(process.execPath, [CLI, 'try', 'S2'], { env, detached: true });
  t.after(() => child.exitCode === null && child.signalCode === null && process.kill(-child.pid, 'SIGKILL'));
  let prepare; // read at once: its file is gone when the hooks run
  t.after(() => prepare && identity(prepare) && process.kill(prepare, 'SIGKILL'));
  let err = '';
  child.stderr.on('data', (text) => (err += text));
  const over = new Promise((resolve) => child.on('close', (code, signal) => resolve([code, signal])));
  await until('prepare', () => existsSync(pid) && readFileSync(pid, 'utf8') !== '');
  prepare = Number(readFileSync(pid, 'utf8'));
  process.kill(-child.pid, 'SIGINT');
  const bound = new Promise((resolve) => setTimeout(resolve, 20_000, 'still running').unref());
  assert.deepEqual(await Promise.race([over, bound]), [3, null], err);
  assert.match(err, /^refused: interrupted: stopped by Ctrl\+C before the command started: nothing is recorded, and the checkout is removed$/m);
  assert.equal(identity(prepare), null);
  assert.deepEqual(readdirSync(join(made.state, 'checkouts')), []);
  assert.equal(made.git('worktree', 'list').split('\n').filter((line) => line.includes('/checkouts/')).length, 0);
  assert.deepEqual([made.trial().tried_at, made.trial().state, existsSync(made.seen)], [null, 'open', false]);
});

test('only an interruptible checkout takes Ctrl+C, and until it is removed', async (t) => {
  const { repo, state } = shown(t);
  const before = process.listenerCount('SIGINT');
  for (const [interruptible, more] of [[undefined, 0], [true, 1]]) {
    const during = await atCommit({ repo, dir: state, commit: 'dev', interruptible }, () => process.listenerCount('SIGINT'));
    assert.deepEqual([during - before, process.listenerCount('SIGINT') - before], [more, 0], `${interruptible}`);
  }
});

test('at the end of a try after the merge, the human says good, bad with why, drop or later', async (t) => {
  const answers = { good: ['good', null], 'BAD the name is cut ': ['bad', 'the name is cut'], drop: ['dropped', null],
    later: ['open', null], '': ['open', null], 'godo': ['open', null] };
  for (const [said, [state, words]] of Object.entries(answers)) {
    const made = merged(t);
    const asked = [];
    process.env.JORCH_STATE_DIR = made.state; // the call opens the registry again once the command is over
    t.after(() => delete process.env.JORCH_STATE_DIR);
    const registry = openRegistry();
    const out = await tryTrial(registry, HUMAN, 'S2', { answer: async (question) => (asked.push(question), said) });
    assert.deepEqual(asked, ['good, bad, drop or later? '], said);
    assert.equal(out, state === 'open' ? 'exit code 0. Kept in the list: to end it, jorch try S2 again in a terminal, or tell the orchestrator'
      : `exit code 0. Recorded: ${state}`);
    assert.deepEqual([made.trial().state, made.trial().words], [state, words], said);
    const notices = made.notices(" WHERE kind = 'trial-bad'");
    if (state !== 'bad') assert.deepEqual(notices, []);
    else {
      assert.deepEqual(notices.map(({ recipient, text }) => [recipient, text]), [['S0', `the human has tried plan hello, merged by S2, and says it is bad: "the name is cut"
Next: propose at once a small task or a framing that corrects it, as for any need; nothing is reverted by itself`]]);
      assert.equal(made.registry.get('SELECT state FROM plan').state, 'done');
    }
  }
});

test('the orchestrator ends a merged trial on words typed in its window since the merge, and no other', async (t) => {
  const made = shown(t);
  const env = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1', ...APPROVED };
  const { type } = talking(made);
  const end = (words, verdict = 'bad', by = env) => made.jorch(['trial', '--end', 'S2', verdict, '--words', words], { env: by });
  type('too early: it is bad');
  refusedCommand(await end('it is bad'), 'not-merged');
  await new Promise((resolve) => setTimeout(resolve, 20));
  made.fixture("UPDATE gate SET trial = 'after' WHERE type = 'go'");
  made.land();
  refusedCommand(await end('it is bad'), 'not-said');
  await new Promise((resolve) => setTimeout(resolve, 20));
  type('now: the name is cut');
  refusedCommand(await end('the name is cut', 'bad', made.env), 'not-orchestrator');
  assert.equal((await made.jorch(['trial', '--end', 'S2', 'maybe', '--words', 'x'], { env })).code, 2);
  assert.equal((await made.jorch(['trial', '--end', 'S2', 'bad'], { env })).code, 2);
  assert.equal(ok(await end('the name is cut')).stdout, 'the trial of S2 ends as bad: a notice says what to do\n');
  assert.deepEqual([made.trial().state, made.trial().words], ['bad', 'the name is cut']);
  assert.equal(made.notices(" WHERE kind = 'trial-bad'").length, 1);
  refusedCommand(await end('the name is cut'), 'no-trial');
});

test('words of the human put a trial off, and what they choose holds for that commit alone', async (t) => {
  const project = await startProject(t, { 'p.md': planText('hello', { acceptance: 'yes' }), 'q.md': planText('more') });
  const { S, H, O, git } = project;
  writeFileSync(join(project.state, 'config.json'), JSON.stringify({ slots: 1 }));
  await project.launch();
  const head = await project.ready();
  const shownNow = () => S.jorch('trial', '--file', project.text(JSON.stringify(WHAT)));
  ok(await shownNow());
  const later = () => S.jorch('gate', 'ask', 'acceptance', '--later', '--words', WORDS);
  refusedCommand(await later(), 'not-tried', /since the trial was shown/);
  assert.equal((await S.jorch('gate', 'ask', 'acceptance', '--later')).code, 2, 'it quotes their words');
  await S.type(`plus tard, ${WORDS}`);
  const asked = JSON.parse(ok(await later()).stdout);
  assert.deepEqual(asked.questions[0].question, `The trial of plan hello is put off: "${WORDS}". What of commit ${head.slice(0, 12)} of S2? Nobody has tried it.`);
  assert.deepEqual(asked.questions[0].options, [
    { label: 'Keep it waiting', description: 'Nothing is merged. Its slot is free for another work, and the plans that need it wait.' },
    { label: 'Merge it, I try it later', description: 'This commit, and no other, may be merged into the trunk once green there, without a trial. The trial stays in your list.' },
  ]);
  // Put off at once: an answer that never comes leaves the work waiting, and its slot is free only once its turn is over.
  const [row] = await project.rows('trial');
  assert.equal(row.later, WORDS);
  await project.go('q.md');
  refusedCommand(await O.jorch('launch', 'more'), 'no-slot');
  await S.answer(asked, 'Keep it waiting');
  ok(await H('gate', 'list'));
  const [gate] = (await project.rows('gate')).filter(({ type }) => type === 'acceptance');
  assert.equal(gate.decision, 'not-yet');
  assert.match((await project.rows('notice')).find(({ object }) => object === `G${gate.id}`).text,
    /\nNext: nothing is merged, and the trial stays put off: end your turn with nothing left in the background\. jorch try S2 of the human ends that$/);
  assert.equal((await project.rows('trial'))[0].later, WORDS);
  refusedCommand(await project.integrate(), 'not-accepted');
  // Asked once more: merged without a trial.
  await S.type(`finalement, ${WORDS}, fusionne`);
  await S.answer(JSON.parse(ok(await later()).stdout), 'Merge it, I try it later');
  ok(await H('gate', 'list'));
  await S.endTurn();
  const [kept] = await project.rows('trial');
  assert.deepEqual([kept.later_at, kept.later], [null, WORDS], 'no longer put off, and why stays for the list');
  assert.match((await project.rows('notice')).at(-1).text, /\nNext: run jorch integrate: nobody has tried this commit$/);
  assert.doesNotMatch(ok(await H('status')).stdout, /waits for you, S2/, 'from that answer on, nobody is waited for');
  const output = ok(await project.integrate()).stdout;
  assert.match(output, /\nNobody has tried this commit\. Its trial stays in the list: jorch try S2\n$/);
  const done = (await project.rows('integration')).find(({ state }) => state === 'integrated');
  const yes = (await project.rows('gate')).find(({ decision }) => decision === 'merge-untried');
  const evidence = JSON.parse(done.evidence);
  assert.deepEqual([evidence.untried, evidence.accepted], [true, `G${yes.id}`]);
  const [trial] = await project.rows('trial');
  assert.equal(JSON.parse(trial.merge).commit, done.merge);
  assert.equal(git('rev-parse', 'dev^2'), head);
  ok(await project.report());
  const report = (await project.rows('notice')).find(({ kind }) => kind === 'report');
  assert.ok(report.text.includes(`trial: nobody has tried commit ${head.slice(0, 12)}, merged, on "try it later" (${evidence.accepted}): jorch try S2`), report.text);
  assert.doesNotMatch(report.text, /ANOMALY/);
  assert.match(ok(await H('status')).stdout, /\nto try when you want: jorch try S2 \(hello\), merged on \S+Z, not tried: "je suis sur la tablette"\n/);
});

test('a yes to merge without a trial holds no more for another commit, nor after a go given since', (t) => {
  const made = shown(t);
  assert.ok(waitingTrial(made.registry, 'S2'));
  made.fixture(`INSERT INTO gate (session, type, repo, plan, revision, target, subject, question, options, state, decision, decided_at)
    VALUES ('S2', 'acceptance', ?, 1, ?, 'hello', ?, 'q', '[]', 'decided', 'merge-untried', ?)`, made.repo, made.revision(), made.head, Date.now() + 1);
  assert.match(made.accepted(), /^G\d+$/);
  assert.equal(waitingTrial(made.registry, 'S2'), undefined);
  made.fixture("UPDATE gate SET decided_at = 1 WHERE type = 'acceptance'");
  assert.throws(made.accepted, refused('not-accepted'), 'a go given since ends it');
  assert.ok(waitingTrial(made.registry, 'S2'), 'and the trial waits again');
});

// The script that the acceptance of this plan plays is about this one.
test('a trial put off frees the slot, is merged without a trial, then ends as bad from the list', async (t) => {
  const files = { 'p.md': planText('hello', { acceptance: 'yes' }), 'q.md': planText('other'), 'r.md': planText('more', { requires: 'hello' }) };
  const project = await startProject(t, files);
  const { S, H, O } = project;
  writeFileSync(join(project.state, 'config.json'), JSON.stringify({ slots: 1 }));
  await project.launch();
  await project.ready();
  ok(await S.jorch('trial', '--file', project.text(JSON.stringify(WHAT))));
  await S.endTurn();
  await project.go('q.md');
  await project.go('r.md');
  refusedCommand(await O.jorch('launch', 'other'), 'no-slot');
  ok(await H('try', 'S2', '--later', WORDS));
  assert.match(ok(await H('status')).stdout, /\nslots: 0 of 1\nwithout a slot, their trial is put off: S2 \(hello\)\n/);
  assert.match(ok(await H('eta')).stdout, /: 0 of 1 slots taken\n/);
  const free = (await project.rows('notice')).filter(({ kind, handled }) => kind === 'slot-free' && !handled);
  assert.match(free[0].text, /plan other \([^)]+\) can start/);
  refusedCommand(await O.jorch('launch', 'more'), 'prerequisite', /hello/);
  ok(await O.jorch('launch', 'other'));
  // It works again, above the number of slots, and is refused nothing.
  await S.type(`${WORDS}, fusionne quand même`);
  assert.match(ok(await H('status')).stdout, /\nslots: 2 of 1, held by S2 \(hello\), S3 \(other\)\n/);
  await S.answer(JSON.parse(ok(await S.jorch('gate', 'ask', 'acceptance', '--later', '--words', WORDS)).stdout), 'Merge it, I try it later');
  ok(await H('gate', 'list'));
  ok(await project.integrate());
  ok(await project.report());
  await S.endTurn();
  // From the list, on a terminal.
  const command = [process.execPath, CLI, 'try', 'S2'].map((word) => `'${word}'`).join(' ');
  const env = cleanEnv({ JORCH_STATE_DIR: project.state, JORCH_ADAPTERS: project.adapters });
  const { status, stdout } = spawnSync('script', ['-qec', command, '/dev/null'], { env, cwd: project.repo, input: 'bad the name is cut\n', encoding: 'utf8', timeout: 60_000 });
  assert.equal(status, 0, stdout);
  assert.match(stdout, /good, bad, drop or later\? [^]*Recorded: bad/);
  const [trial] = await project.rows('trial');
  assert.deepEqual([trial.state, trial.words], ['bad', 'the name is cut']);
  assert.match((await project.rows('notice')).find(({ kind }) => kind === 'trial-bad').text, /says it is bad: "the name is cut"/);
  assert.equal(ok(await H('try')).stdout, 'no trial waits\n');
});

test('tried after the merge: no-trial, then merged without the human, and still listed once the run is closed', async (t) => {
  const project = await startProject(t, { 'p.md': planText('hello', { acceptance: 'after' }) });
  const { S, H, O } = project;
  await project.launch();
  const head = await project.ready();
  refusedCommand(await project.integrate(), 'no-trial', /jorch trial --file <json>/);
  ok(await S.jorch('trial', '--file', project.text(JSON.stringify(WHAT))));
  assert.match(ok(await project.integrate()).stdout, /\nNobody has tried this commit\./);
  ok(await project.report());
  const report = (await project.rows('notice')).find(({ kind }) => kind === 'report');
  assert.ok(report.text.includes(`trial: nobody has tried commit ${head.slice(0, 12)}, merged, its trial comes after the merge: jorch try S2`), report.text);
  await S.endTurn();
  ok(await O.jorch('close', 'S2'));
  assert.match(ok(await H('status')).stdout, /\nto try when you want: jorch try S2 \(hello\), merged on \S+Z, not tried\n/);
});

test('a landing found afterwards leaves its trial in the list all the same', async (t) => {
  const project = await startProject(t, { 'p.md': planText('hello', { acceptance: 'after' }) });
  const { S } = project;
  await project.launch();
  await project.ready();
  ok(await S.jorch('trial', '--file', project.text(JSON.stringify(WHAT))));
  const S2 = project.as({ JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' });
  const call = () => ['integrate', '--review', project.out('review.md')];
  const killed = await S2(...call(), deadlyGit(t, 'update-ref', 'after'));
  assert.equal(killed.signal, 'SIGKILL');
  assert.equal((await project.rows('trial'))[0].merge, null);
  assert.match(ok(await S2(...call())).stdout, /\nNobody has tried this commit\./);
  const [done] = await project.rows('integration');
  assert.equal(JSON.parse((await project.rows('trial'))[0].merge).commit, done.merge);
});

test('a run whose trial is put off may die: it is not told until the putting off ends, nor told as silent', async (t) => {
  const project = await startProject(t, { 'p.md': planText('hello', { acceptance: 'yes' }) });
  const { S, H } = project;
  await project.launch();
  await project.ready(WORK);
  ok(await S.jorch('trial', '--file', project.text(JSON.stringify(WHAT))));
  await S.endTurn();
  ok(await H('try', 'S2', '--later'));
  const kinds = async (kind) => (await project.rows('notice')).filter((row) => row.kind === kind).length;
  project.later(SILENCE_DELAY + 60_000);
  ok(await H('status'));
  assert.equal(await kinds('silent'), 0);
  await project.dies();
  ok(await H('status'));
  assert.equal(await kinds('interrupted'), 0);
  ok(await H('try', 'S2'));
  ok(await H('status'));
  assert.equal(await kinds('interrupted'), 1);
  assert.equal((await project.rows('trial'))[0].tried, '{"code":0}');
});

test('the takeover says that the open trial is put off', async (t) => {
  const made = shown(t);
  made.fixture('UPDATE trial SET later_at = 1');
  made.fixture("INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S3', 'X', ?, 'run', 'active', 1)", made.repo);
  made.fixture("UPDATE run SET session = 'S3'");
  made.fixture("UPDATE trial SET session = 'S3'");
  made.fixture("UPDATE worktree SET session = 'S3'");
  const text = told(made.registry, { outgoing: 'S2', incoming: 'S3', note: 'n', at: Date.now(), lapsed: '[]' });
  assert.match(text, /a trial is open: commit \w{12}, not tried yet, put off\. /);
});
