// The texts of the gates: the questions, their length, the level and the size of a plan.
import { answer } from './helpers/answer.mjs';
import { ask } from './helpers/ask.mjs';
import { MODELS } from './helpers/e2e.mjs';
import { BROWSER, HUMAN, MAIN, NONE, ORDER, ROLE, RUN, checkPayer, plan, refused, reply, setUp, tier, written } from './helpers/gates.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ask as askWith } from '../src/gates-ask.mjs';
import { withdraw } from '../src/gates-withdraw.mjs';

test('a go asked by the command is a closed question that quotes the revision, recommendation first', async (t) => {
  const { jorch, registry, revision, plan: row, gate } = setUp(t);
  const { code, stdout } = await jorch(['gate', 'ask', 'go', 'p.md'], { env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' } });
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(stdout), {
    questions: [
      {
        question: `Give the go to plan hello (p.md, revision ${revision().slice(0, 12)})?\n${ROLE}`,
        header: 'G1',
        options: [
          {
            label: 'Give the go (Recommended)',
            description: 'It may be launched, then merged into the trunk once green, at this revision only.',
          },
          { label: 'Not now', description: 'Nothing starts, and a go already given is withdrawn: nothing more is merged.' },
        ],
        multiSelect: false,
      },
    ],
  });
  assert.equal(row().state, 'no go');
  assert.equal(row().revision, null, 'nothing is authorized yet');
  assert.partialDeepStrictEqual(gate(), { session: 'S1', type: 'go', plan: 1, revision: revision(), state: 'asked' });
  assert.equal(registry.get('SELECT count(*) AS n FROM event WHERE act = ?', 'gate-ask').n, 1);
});

// A choice whose texts have these lengths: the question, then the label and the description of each option. The first label is
// given the mark of the recommended one, which counts too.
const MARK = ' (Recommended)';
function sized(root, { question = 10, labels = [20, 20], descriptions = [10, 10] }) {
  const path = join(root, 'choice.json');
  const options = labels.map((length, rank) => ({
    label: 'abcd'[rank].repeat(length - (rank ? 0 : MARK.length)),
    description: 'd'.repeat(descriptions[rank]),
  }));
  writeFileSync(path, JSON.stringify({ about: 'S1', subject: 'length', question: 'q'.repeat(question), options }));
  return path;
}

test('a question, a label or a description longer than the harness shows is refused, and nothing is kept', async (t) => {
  const { jorch, registry, root } = setUp(t);
  const env = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  const asked = (lengths) => jorch(['gate', 'ask', 'arbitration', '--file', sized(root, lengths)], { env });
  const cases = [
    [{ question: 1991 }, 'take 1 character off the question'],
    [{ question: 2400 }, 'take 410 characters off the question'],
    [{ labels: [20, 1993] }, 'take 3 characters off the label of option 2'],
    [{ labels: [1991, 20] }, 'take 1 character off the label of option 1'],
    [{ descriptions: [1992, 10] }, 'take 2 characters off the description of option 1'],
    [{ question: 1991, descriptions: [10, 1995] }, 'take 1 character off the question, and 5 characters off the description of option 2'],
  ];
  for (const [lengths, take] of cases) {
    const { code, stderr } = await asked(lengths);
    assert.deepEqual([code, stderr], [3, `refused: question-too-long: Claude Code shows 1990 characters at most: ${take}. \
Shorten the text, then ask again\n`]);
  }
  assert.deepEqual(registry.all('SELECT * FROM gate'), []);
  const acts = registry.all('SELECT act FROM event').map(({ act }) => act).filter((act) => act !== 'sign');
  assert.deepEqual(acts, cases.map(() => 'refused'));
  assert.equal((await asked({ question: 1990, labels: [1990, 1990], descriptions: [1990, 1990] })).code, 0);
});

test('a refusal for length leaves an open question and an announcement as they were; an announcement is never refused', (t) => {
  const { registry, root, gate } = setUp(t);
  const need = 'x'.repeat(3000);
  const asked = { kind: 'talk CHAT', need };
  assert.match(ask(registry, MAIN, 'go', undefined, { ...asked, announce: true }), /^G1 is announced/);
  ask(registry, MAIN, 'arbitration', sized(root, {}));
  const before = [gate(1), gate(2)];
  assert.throws(() => ask(registry, MAIN, 'go', undefined, asked), refused('question-too-long'));
  assert.throws(() => ask(registry, MAIN, 'arbitration', sized(root, { question: 1991 })), refused('question-too-long'));
  assert.deepEqual([gate(1), gate(2), gate(3)], [...before, undefined]);
});

test('a question that jorch words says how to ask about less; a caller that gives no limit fails', (t) => {
  const { registry, root, repo, git, fixture } = setUp(t);
  const commit = git('rev-parse', 'dev');
  assert.throws(() => askWith(registry, MAIN, 'go', 'p.md'), /the limit of the harness/);
  assert.equal(registry.get('SELECT count(*) AS n FROM gate').n, 0);
  const says = (way) => (error) => error.code === 'question-too-long' && error.message.endsWith(`. ${way}`);
  const findings = [`${commit}:src/a.txt:some-rule:1`];
  assert.throws(() => ask(registry, MAIN, 'arbitration', undefined, { limit: 100, findings, repo: 'repo' }),
    says('Ask about the findings in several questions'));
  fixture("INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S3', 'T', ?, 'talk', 'reported', 1)", repo);
  // It can be closed: its report is acknowledged, and its conversation can be read, where the human has written nothing.
  fixture(`INSERT INTO report (session, version, verdict, fields, detail, precheck, acknowledged)
    VALUES ('S3', 1, 'done', '{}', 'x', 'OK', 1)`);
  const path = join(root, 'S3.jsonl');
  const row = { type: 'user', isMeta: true, timestamp: new Date().toISOString(), message: { role: 'user', content: 'Started.' } };
  writeFileSync(path, `${JSON.stringify(row)}\n`);
  fixture("INSERT INTO transcript VALUES ('S3', 'talk', ?)", path);
  const closure = { limit: 30 };
  assert.throws(() => ask(registry, MAIN, 'closure', undefined, { ...closure, all: true }), says('Leave sessions out with --keep'));
  assert.throws(() => ask(registry, MAIN, 'closure', undefined, { ...closure, of: 'S3' }), says('Name fewer sessions'));
});

test('every question about a run names its plan in full', async (t) => {
  const { registry, fixture, launch } = setUp(t);
  launch();
  fixture("INSERT INTO repo (path, trunk, label) VALUES ('/web', 'dev', 'web')");
  const asks = (actor, type, ...more) => ask(registry, actor, type, ...more).questions[0].question.split(/[?,]/)[0];
  fixture("UPDATE task SET state = 'failed', failures = 2");
  assert.equal(asks(RUN, 'arbitration'), 'The task of plan repo:hello failed twice in S2. What now');
  fixture("INSERT INTO report (session, version, verdict, fields, detail, precheck) VALUES ('S2', 1, 'done', '{}', '', 'OK')");
  fixture("UPDATE session SET state = 'reported' WHERE address = 'S2'");
  assert.equal(asks(RUN, 'closure'), 'Close session S2 (plan repo:hello)');
});

// The lines of a question under the first one, and a plan whose task asks a level.
const under = ({ questions }) => questions[0].question.split('\n').slice(1).join('\n');
const leveled = (...lines) => plan().replace('- role: implement', ['- role: implement', ...lines].join('\n'));

test('the question of a go says at which level the work will be written, what this replaces, and until when that holds', (t) => {
  const { registry, commit, gate, revision, plan: row } = setUp(t);
  const asked = (level) => ask(registry, MAIN, 'go', 'p.md', level);
  const says = (level, line) => {
    const question = asked(level);
    assert.equal(under(question), `Writes the work: implement, ${line}.\n${NONE}`);
    return question;
  };
  // What the text asks, or does not.
  says({}, tier('standard'));
  for (const [lines, line] of [[['- tier: deep'], tier('deep')],
    [['- effort: low'], tier('standard', 'effort low')], [['- effort: high', '- tier: deep'], tier('deep', 'effort high')]]) {
    commit({ 'p.md': leveled(...lines) });
    says({}, line);
  }
  // Another one at the go, field by field: what is not given is what the text says.
  const text = tier('deep', 'effort high');
  const at = revision();
  says({ tier: 'fast' }, `${tier('fast', 'effort high')}, instead of ${text}`);
  says({ effort: 'low' }, `${tier('deep', 'effort low')}, instead of ${text}`);
  says({ tier: 'deep' }, text);
  const { id } = gate(registry.get('SELECT max(id) AS id FROM gate').id);
  const [former, fast] = [asked({}), says({ tier: 'fast', effort: 'max' }, `${tier('fast', 'effort max')}, instead of ${text}`)];
  assert.partialDeepStrictEqual(gate(id), { tier: 'fast', effort: 'max', state: 'asked' }, 'the same gate');
  assert.throws(() => answer(registry, MAIN, reply(former, 0, 'toolu_0')), refused('unknown-gate'), 'the level seen is not this one');
  answer(registry, MAIN, reply(fast, 0));
  assert.deepEqual([row().state, row().revision, revision()], ['queued', at, at], 'the text does not change');
  // Asked again, it replaces the last go given, and a field left out is never the one of that go.
  says({ effort: 'low' }, `${tier('deep', 'effort low')}, instead of ${tier('fast', 'effort max')}`);
  says({ tier: 'fast', effort: 'max' }, tier('fast', 'effort max'));
  // Withdrawn or refused, then given without a level: the one of the plan again.
  withdraw(registry, HUMAN, 'hello');
  answer(registry, MAIN, reply(says({}, text), 0, 'toolu_2'));
  answer(registry, MAIN, reply(says({ tier: 'standard' }, `${tier('standard', 'effort high')}, instead of ${text}`), 1, 'toolu_3'));
  says({}, text);
  // A go on another revision says nothing of this one.
  answer(registry, MAIN, reply(asked({ tier: 'fast' }), 0, 'toolu_4'));
  commit({ 'p.md': leveled('- effort: high', '- tier: deep').replace('Say hello.', 'Say goodbye.') });
  assert.notEqual(revision(), at);
  says({}, text);
});

// The same plan, or brief, with this many points in its definition of done.
const points = (count, id = 'hello') => plan('Say hello.', id)
  .replace('- D1: it says hello', Array.from({ length: count }, (_, index) => `- D${index + 1}: it says hello`).join('\n'));
const large = (count) => `Large plan: ${count} points in its definition of done. From 10 on, it may be better cut into several plans.`;

test('the go of a plan of 10 points or more says after its estimate that it is large, asked or announced', (t) => {
  const { registry, commit } = setUp(t, points(9));
  const asked = () => under(ask(registry, MAIN, 'go', 'p.md'));
  assert.equal(asked(), ROLE);
  assert.doesNotMatch(ask(registry, MAIN, 'go', 'p.md', { announce: true }), /Large plan/);
  for (const count of [10, 12]) {
    commit({ 'p.md': points(count) });
    assert.equal(asked(), `${ROLE}\n${large(count)}`);
    const lines = ask(registry, MAIN, 'go', 'p.md', { announce: true }).split('\n');
    assert.equal(lines[lines.indexOf('Trial: none.') + 1], large(count));
  }
});

test('the go of a brief of 10 points or more says that it is large before the file', (t) => {
  const { registry, commit } = setUp(t);
  const file = 'docs/briefs/wide.md';
  const asked = (count) => {
    commit({ [file]: points(count, 'wide') });
    return under(ask(registry, MAIN, 'go', file));
  };
  assert.equal(asked(9), `${ROLE}\n\n${points(9, 'wide').trimEnd()}`);
  assert.equal(asked(10), `${ROLE}\n${large(10)}\n\n${points(10, 'wide').trimEnd()}`);
});

test('a level that cannot be is refused at the go, whoever asks it, and nothing is asked', async (t) => {
  const { registry, commit, fixture, gate, jorch, notices } = setUp(t, leveled('- tier: huge'));
  const known = Object.keys(MODELS).join(', ');
  const none = (name) => (error) => error.code === 'plan-tier'
    && error.message === `no model for the tier "${name}" in setup/model-policy.toml of jorch: ask one of ${known}, or give it one there`;
  const go = (level) => ask(registry, MAIN, 'go', 'p.md', level);
  const need = (level) => ask(registry, MAIN, 'go', undefined, { need: 'Talk.', kind: 'talk', ...level });
  for (const level of [{}, { tier: 'deep' }]) assert.throws(() => go(level), none('huge'), 'the text asks it, whatever is given');
  for (const name of ['small', '', 'inherit', 'constructor', MODELS.deep]) {
    for (const act of [go, need]) assert.throws(() => act({ tier: name }), none(name), name);
  }
  const effort = { code: 'plan-effort', message: 'effort must be one of low, medium, high, xhigh, max, not "huge"' };
  for (const act of [go, need]) assert.throws(() => act({ tier: 'deep', effort: 'huge' }), effort);
  assert.deepEqual([gate(1), notices()], [undefined, []]);
  const env = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  const { code, stderr } = await jorch(['gate', 'ask', 'go', 'p.md'], { env });
  assert.deepEqual([code, stderr.startsWith('refused: plan-tier: no model for the tier "huge" ')], [3, true]);
  // One that had a model when the go was given can only be replaced.
  commit({ 'p.md': plan() });
  answer(registry, MAIN, reply(go({ tier: 'deep' }), 0));
  fixture("UPDATE gate SET tier = 'huge'");
  assert.equal(under(go({})), `Writes the work: implement, ${tier('standard')}, instead of ${tier('huge')}.\n${NONE}`);
  commit({ 'p.md': leveled('- effort: huge') });
  assert.throws(() => go({ effort: 'low' }), effort);
});

test('the go of a run at work, given at another level, says that the run has it from its next resume', (t) => {
  const { registry, launch } = setUp(t);
  launch();
  const asked = (level) => under(ask(registry, MAIN, 'go', 'p.md', level));
  assert.equal(asked({ tier: 'deep' }),
    `Writes the work: implement, ${tier('deep')}, instead of ${tier('standard')}. S2 has it from its next resume.\n${NONE}`);
  assert.equal(asked({}), ROLE);
});

test('the question for a need gives the level asked for its session, and only then', async (t) => {
  const { registry, gate, jorch } = setUp(t);
  const asked = (level) => ask(registry, MAIN, 'go', undefined, { need: 'Talk.', kind: 'talk', ...level });
  assert.equal(under(asked({})), 'Talk.');
  for (const [level, line] of [[{ tier: 'deep' }, tier('deep')], [{ effort: 'low' }, 'usual model, effort low'],
    [{ tier: 'fast', effort: 'max' }, tier('fast', 'effort max')]]) {
    assert.equal(under(asked(level)), `The session: ${line}.\nTalk.`);
    assert.partialDeepStrictEqual(gate(), { tier: null, effort: null, ...level });
  }
  asked({});
  assert.partialDeepStrictEqual(gate(), { tier: null, effort: null, asks: 5 });
  const args = ['gate', 'ask', 'go', '--type', 'framing', '--name', 'READ-CI', '--need', 'x', '--tier', 'deep', '--effort', 'high'];
  const { stdout } = await jorch(args, { env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' } });
  assert.equal(under(JSON.parse(stdout)), `The session: ${tier('deep', 'effort high')}.\nx`);
});

test('an effort set by a variable in the settings of the trunk or of the human is said in the question, which it does not stop', async (t) => {
  const { root, repo, commit, jorch } = setUp(t, leveled('- effort: high'));
  const name = 'CLAUDE_CODE_EFFORT_LEVEL';
  const settings = (value) => JSON.stringify({ env: { OTHER: 'x', ...(value !== undefined && { [name]: value }) } });
  const HOME = join(root, 'home');
  const mine = join(HOME, '.claude', 'settings.json');
  mkdirSync(join(HOME, '.claude'), { recursive: true });
  const asked = async (...what) => {
    const { code, stdout, stderr } = await jorch(['gate', 'ask', 'go', ...what], { env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1', HOME } });
    assert.equal(code, 0, stderr);
    return under(JSON.parse(stdout));
  };
  const line = `Writes the work: implement, ${tier('standard', 'effort high')}.`;
  const wins = (where, value) => `${line}\n${name}, in ${where}, wins over this effort: "${value}".\n${NONE}`;
  assert.equal(await asked('p.md'), `${line}\n${NONE}`);
  for (const text of ['{', 'null', settings(), settings('')]) {
    writeFileSync(mine, text);
    assert.equal(await asked('p.md'), `${line}\n${NONE}`, text);
  }
  writeFileSync(mine, settings('low'));
  assert.equal(await asked('p.md'), wins('~/.claude/settings.json', 'low'));
  // A session works in what the trunk has, and that wins over the file of the human. Not in what the main checkout holds.
  mkdirSync(join(repo, '.claude'));
  writeFileSync(join(repo, '.claude', 'settings.json'), settings('max'));
  assert.equal(await asked('p.md'), wins('~/.claude/settings.json', 'low'));
  rmSync(join(repo, '.claude'), { recursive: true });
  commit({ '.claude/settings.json': settings('medium') });
  assert.equal(await asked('p.md'), wins('.claude/settings.json on dev', 'medium'));
  // For a need, beside its level only.
  const need = ['--type', 'talk', '--name', 'READ-CI', '--need', 'Talk.'];
  assert.equal(await asked(...need), 'Talk.');
  assert.match(await asked(...need, '--effort', 'high'), new RegExp(`^The session: usual model, effort high\\.\n${name}, in .*"medium"\\.\nTalk\\.$`));
});

test('the question for a need says that its session has Claude in Chrome, alone or under its level, as last asked', async (t) => {
  const { root, registry, gate, commit, jorch } = setUp(t);
  const asked = (more) => ask(registry, MAIN, 'go', undefined, { need: 'Talk.', kind: 'talk', checkPayer, ...more });
  assert.equal(under(asked({ chrome: true })), `${BROWSER}\nTalk.`);
  assert.partialDeepStrictEqual(gate(), { chrome: 1, asks: 1 });
  assert.equal(under(asked({})), 'Talk.');
  assert.partialDeepStrictEqual(gate(), { chrome: 0, asks: 2 });
  assert.equal(under(asked({ chrome: true, effort: 'low' })), `The session: usual model, effort low.\n${BROWSER}\nTalk.`);
  assert.partialDeepStrictEqual(gate(), { chrome: 1, asks: 3 });
  // A setting that wins over an effort is said beside a level only, and stays next to it.
  const name = 'CLAUDE_CODE_EFFORT_LEVEL';
  commit({ '.claude/settings.json': JSON.stringify({ env: { [name]: 'max' } }) });
  const command = async (...more) => {
    const args = ['gate', 'ask', 'go', '--type', 'framing', '--name', 'READ-CI', '--need', 'x', '--chrome', ...more];
    const env = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1', HOME: join(root, 'home') };
    const { code, stdout, stderr } = await jorch(args, { env });
    assert.equal(code, 0, stderr);
    return under(JSON.parse(stdout));
  };
  assert.equal(await command(), `${BROWSER}\nx`);
  assert.equal(await command('--effort', 'high'),
    `The session: usual model, effort high.\n${name}, in .claude/settings.json on dev, wins over this effort: "max".\n${BROWSER}\nx`);
});

test('the go of a plan has no --chrome', async (t) => {
  const { jorch, registry } = setUp(t);
  const env = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  for (const more of [[], ['--announce']]) {
    const { code, stderr } = await jorch(['gate', 'ask', 'go', 'p.md', '--chrome', ...more], { env });
    assert.deepEqual([code, stderr.startsWith('usage: jorch gate ask go <plan file>')], [2, true], stderr);
  }
  assert.deepEqual(registry.all('SELECT id FROM gate'), []);
});

test('the go of a plan gives its estimate under the level, asked or announced, and nothing is decided on it', async (t) => {
  const made = written(t);
  const { registry, announce, say, type, gate } = made;
  const estimated = (text) => made.commit({ 'p.md': leveled(`- estimate: ${text}`.trimEnd()) });
  const last = () => under(ask(registry, MAIN, 'go', 'p.md')).split('\n');
  for (const [text, line] of [['40 min, 3 $', '40 min, 3 $.'], ['5 min, 0.50 $', '5 min, 0.5 $.'], ['soon', 'cannot be read ("soon").'],
    ['', 'cannot be read ("").']]) {
    estimated(text);
    assert.deepEqual(last(), [ROLE.split('\n')[0], `Estimate: ${line}`, 'Trial: none.']);
  }
  // Announced: the line is there, the words that must be said are those of today, and a yes gives the go.
  const said = announce();
  assert.ok(said.includes(`\nEstimate: cannot be read ("").\nTrial: none.\nSay it to the human as text, which holds "G5", "hello": ${ORDER}. Once they say yes:\n`), said);
  say('G5 hello');
  type('yes');
  assert.match(await made.yes('G5', 'yes'), /^G5: go given to plan hello\.\nWrites .*\nEstimate: cannot be read \(""\)\.\nTrial: none\.\nNext: run jorch launch hello$/);
  assert.equal(gate(5).decision, 'go');
});
